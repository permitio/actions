import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { messageContext } from '#slack-notify-test/fakes';
import type { PartResult } from '#slack-notify/part';
import { readParts } from '#slack-notify/part-fields';
import { check } from '#slack-notify/parts/check';
import { Shape } from '#slack-notify/shape';

type Option = Readonly<Record<string, unknown>>;
type Outputs = Readonly<Record<string, string>>;

const COUNTS = [
  { key: 'missing', one: 'missing operation', many: 'missing operations' },
  { key: 'known', one: 'known gap', many: 'known gaps', informational: true },
];
const OUTPUT_COUNTS = [
  { count: '{needs.gate.outputs.critical}', one: 'CRITICAL', many: 'CRITICAL' },
  { count: '{needs.gate.outputs.high}', one: 'HIGH', many: 'HIGH' },
  {
    count: '{needs.gate.outputs.total}',
    one: 'finding in the report',
    many: 'findings in the report',
    informational: true,
  },
];

interface Given {
  readonly outputs?: Outputs;
  /** How the job `gate` ended. */
  readonly ended?: string;
  readonly files?: Readonly<Record<string, string | { readonly why: string }>>;
}

function evaluate(option: Option, { outputs = {}, ended = 'success', files }: Given = {}) {
  const parts = new Shape([{ type: 'check', title: 'Schema', ...option }], 'config.parts');
  const needs = { gate: { result: ended, outputs } };
  const [part] = readParts(parts, { check }, messageContext({ needs, files: files ?? {} }));
  assert.ok(part);
  return part.result;
}

function withReport(report: unknown, option: Option = {}, ended?: string): PartResult {
  const text = typeof report === 'string' ? report : JSON.stringify(report);
  return evaluate(
    { report: '{needs.gate.outputs.report}', ...option },
    { outputs: { report: text }, ...(ended === undefined ? {} : { ended }) },
  );
}

function assertNoResult({ lines, phrases, produced }: PartResult, line: string): void {
  assert.deepEqual(lines, [line]);
  assert.deepEqual(phrases, [{ level: 'alert', text: 'Schema gave no result', failed: true }]);
  assert.equal(produced, null);
}

describe('check with a result', () => {
  const option = { result: '{needs.gate.outputs.exit}' };

  it('passes', () => {
    for (const exit of ['0', 'success', 'passed', 'pass', 'true']) {
      const { lines, phrases, lists, produced } = evaluate(option, { outputs: { exit } });
      assert.deepEqual(lines, [':white_check_mark: Passed.']);
      assert.deepEqual(phrases, []);
      assert.deepEqual(lists, []);
      assert.equal(produced, true);
    }
    const { lines } = evaluate({ ...option, result: '0', passed: 'The spec matches `api.json`' });
    assert.deepEqual(lines, [':white_check_mark: The spec matches `api.json`.']);
  });

  it('finds something', () => {
    for (const exit of ['1', 'failure', 'found', 'fail']) {
      const { lines, phrases } = evaluate(option, { outputs: { exit } });
      assert.deepEqual(lines, [':rotating_light: Schema found a problem.']);
      assert.deepEqual(phrases, [{ level: 'alert', text: 'Schema found a problem' }]);
    }
    const { lines, phrases } = evaluate({ ...option, result: '1', found: 'the schema drifted' });
    assert.deepEqual(lines, [':rotating_light: The schema drifted.']);
    assert.deepEqual(phrases, [{ level: 'alert', text: 'the schema drifted' }]);
  });

  it('takes a bold title and whole sentences from the configuration', () => {
    const words = { title: '*Schema* of `web`', found: 'It drifted.' };
    const found = evaluate({ result: '1', ...words });
    assert.deepEqual(found.lines, [':rotating_light: It drifted.']);
    const none = evaluate({ result: '2', ...words, reason: 'The server said…' });
    assert.deepEqual(none.lines, [':x: No result: The server said…']);
    assert.deepEqual(none.phrases, [
      { level: 'alert', text: 'Schema of `web` gave no result', failed: true },
    ]);
  });

  it('has no result for any other value, or for none', () => {
    const cases: readonly (readonly [Outputs, string])[] = [
      [{}, ':x: No result: the check gave none.'],
      [{ exit: ' ' }, ':x: No result: the check gave none.'],
      [{ exit: '2' }, ':x: No result: the check ended with `2`.'],
      [{ exit: 'cancelled' }, ':x: No result: the check ended with `cancelled`.'],
      [{ exit: '-1' }, ':x: No result: the check ended with `-1`.'],
      [{ exit: 'constructor' }, ':x: No result: the check ended with `constructor`.'],
      [{ exit: '<!here>`' }, ':x: No result: the check ended with `&lt;!here&gt;’`.'],
    ];
    for (const [outputs, line] of cases) {
      assertNoResult(evaluate(option, { outputs }), line);
    }
  });

  it('says how the job ended', () => {
    const ofJob = { ...option, job: 'gate' };
    assertNoResult(
      evaluate(ofJob, { ended: 'cancelled' }),
      ':x: No result: the check gave none. The gate job was cancelled.',
    );
    const found = evaluate(ofJob, { outputs: { exit: '1' }, ended: 'failure' });
    assert.deepEqual(found.lines, [
      ':rotating_light: Schema found a problem. The gate job failed.',
    ]);
    assert.deepEqual(found.phrases, [{ level: 'alert', text: 'Schema found a problem' }]);
    const passed = evaluate(ofJob, { outputs: { exit: '0' }, ended: 'failure' });
    assert.deepEqual(passed.lines, [
      ':white_check_mark: Passed.',
      ':x: The gate job failed, so the run is not clean.',
    ]);
    assert.deepEqual(passed.phrases, [
      { level: 'alert', text: 'Schema passed, but the gate job failed', failed: true },
    ]);
  });

  it('is not complete when it has a reason besides its result', () => {
    const reasoned = { ...option, reason: '{needs.gate.outputs.why}' };
    const found = evaluate(reasoned, {
      outputs: { exit: '1', why: 'one <source> did not answer' },
    });
    assert.deepEqual(found.lines, [
      ':rotating_light: Schema found a problem.',
      ':x: Not complete: one &lt;source&gt; did not answer.',
    ]);
    assert.deepEqual(found.phrases, [
      { level: 'alert', text: 'Schema found a problem' },
      { level: 'alert', text: 'Schema did not complete', failed: true },
    ]);
    const passed = evaluate(reasoned, { outputs: { exit: '0', why: 'one is left' } });
    assert.deepEqual(passed.phrases, [
      { level: 'alert', text: 'Schema did not complete', failed: true },
    ]);
    assertNoResult(
      evaluate(reasoned, { outputs: { exit: '2', why: 'the server did not answer' } }),
      ':x: No result: the server did not answer.',
    );
    assert.deepEqual(evaluate(reasoned, { outputs: { exit: '0' } }).phrases, []);
  });

  it('can be a notice', () => {
    const notice = { ...option, level: 'notice', found: 'a tool has a newer release' };
    const found = evaluate(notice, { outputs: { exit: '1' } });
    assert.deepEqual(found.lines, [':information_source: A tool has a newer release.']);
    assert.deepEqual(found.phrases, [{ level: 'notice', text: 'a tool has a newer release' }]);
    const none = evaluate(notice);
    assert.deepEqual(none.lines, [':warning: No result: the check gave none.']);
    assert.deepEqual(none.phrases, [
      { level: 'notice', text: 'Schema gave no result', failed: true },
    ]);
  });
});

describe('check with counts of outputs', () => {
  const option = { counts: OUTPUT_COUNTS, passed: 'No CRITICAL or HIGH finding' };

  it('finds something when a count is above 0', () => {
    const outputs = { critical: '2', high: '0', total: '41' };
    const { lines, phrases } = evaluate(option, { outputs });
    assert.deepEqual(lines, [':rotating_light: 2 CRITICAL, 0 HIGH, 41 findings in the report.']);
    assert.deepEqual(phrases, [{ level: 'alert', text: '2 CRITICAL' }]);
  });

  it('passes when every count but the informational ones is 0', () => {
    const outputs = { critical: '0', high: '0', total: '1' };
    const { lines, phrases } = evaluate(option, { outputs });
    assert.deepEqual(lines, [
      ':white_check_mark: No CRITICAL or HIGH finding. 1 finding in the report.',
    ]);
    assert.deepEqual(phrases, []);
    const none = evaluate(option, { outputs: { ...outputs, total: '0' } });
    assert.deepEqual(none.lines, [':white_check_mark: No CRITICAL or HIGH finding.']);
  });

  it('has no result without every count: an empty one is not 0', () => {
    for (const outputs of [{}, { critical: '2', high: '', total: '41' }]) {
      assertNoResult(evaluate(option, { outputs }), ':x: No result: the check left out a count.');
    }
  });

  it('lets the result say whether the counts can be used', () => {
    const parsed = { ...option, result: '{needs.gate.outputs.parsed}' };
    const outputs = { critical: '0', high: '3', total: '41' };
    const found = evaluate(parsed, { outputs: { ...outputs, parsed: 'true' } });
    assert.deepEqual(found.phrases, [{ level: 'alert', text: '3 HIGH' }]);
    assertNoResult(
      evaluate(parsed, { outputs: { ...outputs, parsed: 'false' } }),
      ':x: No result: the check ended with `false`.',
    );
    assertNoResult(evaluate(parsed, { outputs }), ':x: No result: the check gave none.');
  });

  it('has no result when the result and the counts contradict each other', () => {
    const both = { ...option, result: '{needs.gate.outputs.exit}' };
    assertNoResult(
      evaluate(both, { outputs: { exit: '0', critical: '1', high: '2', total: '3' } }),
      ':x: No result: the check passed, but counted 1 CRITICAL, 2 HIGH.',
    );
    assertNoResult(
      evaluate(both, { outputs: { exit: '1', critical: '0', high: '0', total: '3' } }),
      ':x: No result: the check found something, but counted nothing.',
    );
  });

  it('finds something without a count when the configuration has words for it', () => {
    const both = { ...option, result: '1', found: 'a waiver has expired' };
    for (const outputs of [{}, { critical: '0', high: '0', total: '3' }]) {
      const { lines, phrases } = evaluate(both, { outputs });
      assert.deepEqual(lines, [':rotating_light: A waiver has expired.']);
      assert.deepEqual(phrases, [{ level: 'alert', text: 'a waiver has expired' }]);
    }
  });

  it('refuses an output that is not a whole number, without its value', () => {
    for (const critical of ['two', '-1', '1.5', '1e3', '9'.repeat(16)]) {
      assert.throws(() => evaluate(option, { outputs: { critical, high: '0', total: '0' } }), {
        name: 'InputError',
        message: 'config.parts[0].counts[0].count does not give a whole number.',
      });
    }
  });
});

function reportFile(file: string | { readonly why: string }) {
  return { 'reports/schema.json': file };
}

describe('check with a report', () => {
  it('passes, with the informational counts', () => {
    const { lines, phrases } = withReport(
      { result: 'passed', missing: 0, known: 2 },
      { counts: COUNTS },
    );
    assert.deepEqual(lines, [':white_check_mark: Passed. 2 known gaps.']);
    assert.deepEqual(phrases, []);
  });

  it('counts the numbers and the lists of the report', () => {
    const { lines, phrases } = withReport(
      { result: 'found', exit_code: 1, missing: ['a', 'b'], known: 1 },
      { counts: COUNTS },
    );
    assert.deepEqual(lines, [':rotating_light: 2 missing operations, 1 known gap.']);
    assert.deepEqual(phrases, [{ level: 'alert', text: '2 missing operations' }]);
  });

  it('shows what a line has in backticks as code, so that it reads as it is spelled', () => {
    const lines = [
      '`typing_extensions` 1.0: a_b fixed in `1.1*`',
      'an open ` alone',
      'an empty `` pair',
      '`<!here>` and `@channel`',
    ];
    assert.deepEqual(withReport({ result: 'found', lines }).lists[0]?.lines, [
      '• `typing_extensions` 1.0: a_b fixed in `1.1*`',
      '• an open ’ alone',
      '• an empty ’’ pair',
      '• `&lt;!here&gt;` and `@\u200Bchannel`',
    ]);
  });

  it('lists its lines, which cannot ping, link or format', () => {
    const hostile = '<!channel> *x* <https://evil.example|click>\nnext';
    const { lists } = withReport({ result: 'found', lines: [hostile, 'y'.repeat(1001)] });
    assert.deepEqual(lists, [
      {
        title: '*Schema*',
        lines: [
          '• &lt;!channel&gt; ∗x∗ &lt;https://evil.example|click&gt; next',
          `• ${'y'.repeat(1000)}…`,
        ],
        max: 10,
      },
    ]);
  });

  it('shows the first line of the reason', () => {
    const report = { result: 'did not run', reason: `fetch\`${'z'.repeat(300)}\nstack trace` };
    assertNoResult(
      withReport(report, { counts: COUNTS }),
      `:x: No result: \`fetch’${'z'.repeat(294)}…\`.`,
    );
    const partly = withReport({ result: 'found', reason: 'one source did not answer\nstack' });
    assert.deepEqual(partly.lines, [
      ':rotating_light: Schema found a problem.',
      ':x: Not complete: `one source did not answer`.',
    ]);
  });

  it('has no result for a report that cannot be used, and says why', () => {
    const cases: readonly (readonly [unknown, string])[] = [
      ['', 'the check wrote no report'],
      ['{"result": "passed"', 'the report is not JSON'],
      [[], 'the report is not an object'],
      [{ missing: 1, known: 0 }, 'the report has no result'],
      [{ result: 7 }, 'the report.result is not text'],
      [{ result: 'passed', exit_code: 1 }, 'has an exit code that does not match its result'],
      [{ result: 'found', exit_code: 2 }, 'has an exit code that does not match its result'],
      [{ result: 'found', known: 0 }, 'the report has no missing'],
      [
        { result: 'found', missing: -1, known: 0 },
        'the report.missing is not a whole number from 0',
      ],
      [{ result: 'found', missing: '1', known: 0 }, 'the report.missing is not a whole number'],
      [{ result: 'found', missing: 1, known: 0, lines: 'x' }, 'the report.lines is not a list'],
      [{ result: 'passed', missing: 1, known: 0 }, 'the check passed, but counted 1 missing op'],
      [{ result: 'found', missing: 0, known: 4 }, 'the check found something, but counted nothing'],
      [{ result: 'skipped' }, 'the check ended with `skipped`'],
    ];
    for (const [report, why] of cases) {
      const { lines, phrases } = withReport(report, { counts: COUNTS });
      assert.match(lines.join('\n'), /^:x: No result: [^\n]+\.$/u);
      assert.ok(lines[0]?.includes(why), `${lines[0]} does not say: ${why}`);
      assert.deepEqual(
        phrases.map(({ failed }) => failed),
        [true],
      );
    }
  });

  it('has no result when the report does not match how the step ended', () => {
    const step = { result: '{needs.gate.result}' };
    const report = { result: 'passed' };
    assert.deepEqual(withReport(report, step, 'success').phrases, []);
    assertNoResult(
      withReport(report, step, 'failure'),
      ':x: No result: the report says `passed`, but the check ended with `failure`.',
    );
  });

  it('reads it from a file', () => {
    const option = { file: 'reports/{needs.gate.outputs.name}.json' };
    const outputs = { name: 'schema' };
    const found = evaluate(option, { outputs, files: reportFile('{"result": "found"}') });
    assert.deepEqual(found.phrases, [{ level: 'alert', text: 'Schema found a problem' }]);
    assertNoResult(evaluate(option, { outputs }), ':x: No result: the check wrote no report.');
    assertNoResult(
      evaluate(option, { outputs, files: reportFile('\n') }),
      ':x: No result: the check wrote no report.',
    );
    assertNoResult(
      evaluate(option, { outputs, files: reportFile({ why: 'it is a directory' }) }),
      ':x: No result: the report could not be read, because it is a directory.',
    );
  });
});

describe('the options of check', () => {
  it('refuses those that cannot work', () => {
    const one = { one: 'gap', many: 'gaps' };
    const refused: readonly (readonly [Option, RegExp])[] = [
      [{}, /^config\.parts\[0\] has none of result, report, file and counts$/u],
      [{ result: '0', level: 'ok' }, /^config\.parts\[0\]\.level is not one of alert, notice$/u],
      [{ counts: [one] }, /counts\[0\] does not have one of count and key$/u],
      [
        { report: 'x', counts: [{ ...one, key: 'a', count: '1' }] },
        /counts\[0\] does not have one of count and key$/u,
      ],
      [{ counts: [{ ...one, key: 'a' }] }, /counts\[0\] has a key, but its check has no report$/u],
      [{ counts: [{ count: '1', one: 'gap' }] }, /counts\[0\] has no many$/u],
      [{ counts: [{ ...one, count: '1', name: 'a' }] }, /counts\[0\] has unknown keys: name$/u],
      [{ file: '{needs.gate.outputs.none}' }, /^config\.parts\[0\]\.file is empty$/u],
      [{ result: '{needs.other.result}' }, /^needs has no job "other"\./u],
    ];
    for (const [option, message] of refused) {
      assert.throws(() => evaluate(option), { message });
    }
  });
});
