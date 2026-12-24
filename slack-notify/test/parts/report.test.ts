import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { finding, FORMATS, reportFile } from '#slack-notify-test/invented';
import { type Given, messageContext } from '#slack-notify-test/fakes';
import type { PartResult } from '#slack-notify/part';
import { reportPart } from '#slack-notify/parts/report';
import { Shape } from '#slack-notify/shape';

const PART = { type: 'report', title: 'Demo', format: 'demo', file: 'demo.json' };
const HIGH = finding();
const LOW = finding({ ids: ['CVE-2099-0002'], severity: 'LOW', fix: null });
const NOTHING = reportFile([]);

function evaluate(part: object, given: Given): PartResult {
  return reportPart(FORMATS).evaluate(new Shape(part, 'config.parts[0]'), messageContext(given));
}

/** A part with one report. */
function single(content: string, options: object = {}, given: Given = {}): PartResult {
  return evaluate({ ...PART, ...options }, { ...given, files: { 'demo.json': content } });
}

function texts({ phrases }: PartResult): readonly string[] {
  return phrases.map(({ level, text }) => `${level}: ${text}`);
}

const SCAN_FAILED = { needs: { scan: { result: 'failure', outputs: {} } } };

describe('a part with one report', () => {
  it('says what was scanned when nothing is found', () => {
    assert.deepEqual(single(reportFile([], { scanned: '62 packages' })), {
      produced: true,
      phrases: [],
      lines: [':white_check_mark: Nothing found.', 'Scanned: 62 packages.'],
      findings: [],
      lists: [],
    });
  });

  it('counts the findings, one of several rows once, and leaves their phrase to the message', () => {
    const result = single(reportFile([HIGH, LOW, HIGH]));
    assert.deepEqual(result.lines, ['1 high, 1 low: 1 with a fix, 1 with no fix yet.']);
    assert.deepEqual(texts(result), []);
    assert.equal(result.findings.length, 3);
  });

  it('alerts when there is no report', () => {
    const result = evaluate(PART, {});
    assert.equal(result.produced, false);
    assert.deepEqual(result.lines, [':x: There is no report, which is not a clean result.']);
    assert.deepEqual(result.phrases, [{ level: 'alert', text: 'no Demo report', failed: true }]);
  });

  it('alerts when the report cannot be read, with the place and never the value', () => {
    const results = [
      evaluate(PART, { files: { 'demo.json': { why: 'it is a link' } } }),
      single('{"private value": '),
      single('{"findings": "private value"}'),
      single(''),
    ];
    assert.deepEqual(
      results.map(({ lines }) => lines),
      [
        [':x: The report could not be read: it is a link.'],
        [':x: The report could not be read: the report is not JSON.'],
        [':x: The report could not be read: the report.findings is not a list.'],
        [':x: The report could not be read: the report is not JSON.'],
      ],
    );
    for (const result of results) {
      assert.equal(result.produced, false);
      assert.deepEqual(texts(result), ['alert: an unreadable Demo report']);
    }
  });

  it('does not hide a defect of a format', () => {
    assert.throws(() => single(NOTHING, { format: 'broken' }), TypeError);
  });

  it('has the reasons of many scans, up to 1000 characters', () => {
    const reasons = Array.from({ length: 12 }, (_, index) => `scan ${index}: the report is empty`);
    const incomplete = reasons.join('; ');
    const [line] = single(reportFile([], { incomplete })).lines;
    assert.equal(line, `:x: The scan is incomplete: ${incomplete}.`);
    const [cut = ''] = single(reportFile([], { incomplete: 'x'.repeat(3000) })).lines;
    assert.match(cut, /: x{1000}…\.$/u);
  });

  it('alerts when the scan is incomplete, and still has what it found', () => {
    const incomplete = { incomplete: '2 <files> were skipped', scanned: '3 files' };
    const empty = single(reportFile([], incomplete));
    assert.equal(empty.produced, false);
    assert.deepEqual(empty.lines, [
      ':x: The scan is incomplete: 2 &lt;files&gt; were skipped.',
      'Scanned: 3 files.',
    ]);
    const found = single(reportFile([HIGH], incomplete));
    assert.equal(found.produced, true);
    assert.equal(found.findings.length, 1);
    for (const result of [empty, found]) {
      assert.deepEqual(texts(result), ['alert: an incomplete Demo report']);
    }
  });

  it('says the notes of the scanner', () => {
    const result = single(reportFile([], { notes: ['1 *old* rule'] }));
    assert.deepEqual(texts(result), ['notice: 1 ∗old∗ rule']);
    assert.ok(result.lines.includes(':information_source: 1 ∗old∗ rule.'));
  });
});

/** Whether what the scan found can explain that its job ended with `result`. */
function explained(result: string): readonly unknown[] {
  const needs = { scan: { result, outputs: {} } };
  const { phrases } = single(reportFile([HIGH]), { job: 'scan' }, { needs });
  return phrases.map(({ unlessFound }) => unlessFound);
}

describe('the job of a part', () => {
  it('alerts when it failed with nothing to show for it', () => {
    const result = single(NOTHING, { job: 'scan' }, SCAN_FAILED);
    assert.deepEqual(texts(result), ['alert: the scan job failed']);
    assert.deepEqual(result.lines.at(-1), ':x: The scan job failed.');
    assert.equal(result.phrases[0]?.failed, true);
  });

  it('can be explained by what it found, but not when it was cancelled', () => {
    assert.deepEqual(explained('failure'), [true]);
    assert.deepEqual(explained('cancelled'), [undefined]);
    assert.deepEqual(explained('skipped'), [undefined]);
    assert.deepEqual(explained('success'), []);
  });

  it('is the only reason when it left no report', () => {
    const result = evaluate({ ...PART, job: 'scan' }, SCAN_FAILED);
    assert.deepEqual(texts(result), ['alert: the scan job failed']);
    assert.equal(result.lines.length, 2);
  });

  it('is the reason for the steps after it, which the field has too', () => {
    const steps = { download: { outcome: 'skipped' } };
    const options = { job: 'scan', step: 'download' };
    const result = single(reportFile([HIGH]), options, { ...SCAN_FAILED, steps });
    assert.deepEqual(texts(result), ['alert: the scan job failed']);
    assert.equal(result.phrases[0]?.unlessFound, undefined);
    assert.deepEqual(result.lines.slice(-2), [
      ':x: The scan job failed.',
      ':x: The download step did not run.',
    ]);
  });

  it('is said together with an incomplete report', () => {
    const report = reportFile([HIGH], { incomplete: 'the index is old' });
    assert.deepEqual(texts(single(report, { job: 'scan' }, SCAN_FAILED)), [
      'alert: the scan job failed',
      'alert: an incomplete Demo report',
    ]);
  });
});

const OF_TWO_PACKAGES = [HIGH, finding({ package: 'stdlib' })];

function levels(option: unknown, findings = OF_TWO_PACKAGES): readonly unknown[] {
  return single(reportFile(findings), { level: option }).findings.map(({ level }) => level);
}

describe('the level option', () => {
  it('decides for every finding, or by package', () => {
    assert.deepEqual(levels('alert'), ['alert', 'alert']);
    assert.deepEqual(levels({ '*': 'alert', stdlib: 'notice' }), ['alert', 'notice']);
    assert.deepEqual(levels({ stdlib: 'notice' }), [undefined, 'notice']);
  });

  it('does not change what the scanner decided', () => {
    assert.deepEqual(levels('alert', [finding({ level: 'notice' })]), ['notice']);
  });

  it('refuses another level', () => {
    assert.throws(() => levels('ok'), /config\.parts\[0\]\.level is not one of alert, notice/u);
    assert.throws(() => levels({ stdlib: 'none' }), /level\.stdlib is not one of/u);
  });
});

describe('a part with several reports', () => {
  const FILES = [
    { name: 'web', file: 'web.json' },
    { name: 'api', file: '{env.FOLDER}/api.json' },
    { name: 'job', file: 'job.json' },
  ];
  const { file: _, ...SEVERAL } = PART;
  const several = (files: NonNullable<Given['files']>, options: object = {}): PartResult =>
    evaluate({ ...SEVERAL, files: FILES, ...options }, { files, env: { FOLDER: 'reports' } });

  it('says what each of them scanned', () => {
    const result = several({
      'web.json': reportFile([], { scanned: '62 packages' }),
      'reports/api.json': reportFile([], { scanned: '7 packages' }),
      'job.json': NOTHING,
    });
    assert.equal(result.produced, true);
    assert.deepEqual(texts(result), []);
    assert.deepEqual(result.lines, [
      ':white_check_mark: Nothing found in `web` (62 packages), `api` (7 packages), `job`.',
    ]);
  });

  it('has the problems first, then what was found, and counts a finding of two reports once', () => {
    const result = several({
      'web.json': NOTHING,
      'reports/api.json': reportFile([HIGH, LOW]),
      'job.json': reportFile([HIGH], { incomplete: 'no index' }),
    });
    assert.equal(result.produced, true);
    assert.deepEqual(result.lines, [
      '1 high, 1 low: 1 with a fix, 1 with no fix yet.',
      ':x: 1 of 3 reports without a full result.',
      ':x: `job`: 1 high; incomplete: no index',
      '`api`: 1 high, 1 low',
      ':white_check_mark: Nothing found in `web`.',
    ]);
    assert.deepEqual(texts(result), ['alert: 1 of 3 Demo reports without a full result']);
    assert.deepEqual(
      result.findings.map(({ report }) => report),
      ['api', 'api', 'job'],
    );
  });

  it('says a note once, with the reports that have it', () => {
    const result = several({
      'web.json': reportFile([], { notes: ['old base', 'web only'] }),
      'reports/api.json': reportFile([], { notes: ['old base'] }),
      'job.json': NOTHING,
    });
    assert.deepEqual(texts(result), ['notice: old base (web, api)', 'notice: web only (web)']);
    assert.ok(result.lines.includes(':information_source: old base (web, api).'));
  });

  it('alerts when all are missing or cannot be read', () => {
    const result = several({ 'web.json': 'text' });
    assert.equal(result.produced, false);
    assert.deepEqual(texts(result), ['alert: 3 of 3 Demo reports without a full result']);
    assert.deepEqual(result.lines.slice(1), [
      ':x: `web`: could not be read: the report is not JSON',
      ':x: `api`: no report',
      ':x: `job`: no report',
    ]);
  });

  it('shows some of many reports, and a line for each that has a problem or a finding', () => {
    const names = Array.from({ length: 20 }, (_none, index) => `tag-${index}`);
    const linesFor = (count: number, clean: number): readonly string[] => {
      const files = names.slice(0, clean).map((name) => [`${name}.json`, NOTHING] as const);
      return evaluate(
        { ...PART, file: '{name}.json', names: names.slice(0, count).join(' ') },
        { files: Object.fromEntries(files) },
      ).lines;
    };
    const missing = linesFor(20, 10);
    assert.equal(missing[1], ':x: `tag-10`: no report');
    assert.equal(missing[8], ':x: `tag-17`: no report');
    assert.equal(missing[9], '…and 2 more.');
    assert.match(missing[10] ?? '', /Nothing found in `tag-0`, .*`tag-7` \+2 more\.$/u);
    assert.equal(missing.length, 11);
    assert.equal(linesFor(16, 8)[9], linesFor(8, 8)[0]);
    assert.match(linesFor(8, 8)[0] ?? '', /`tag-7`\.$/u);
  });
});

/** A part with a report for each name in the output of a job. */
function named(tags: string, options: object = {}): PartResult {
  const names = '{needs.tags.outputs.tags}';
  return evaluate(
    { ...PART, file: 'reports/{name}.json', names, ...options },
    {
      needs: { tags: { result: 'success', outputs: { tags } } },
      files: { 'reports/1.2.0.json': NOTHING, 'reports/1.3.0.json': reportFile([HIGH]) },
    },
  );
}

describe('the names option', () => {
  it('reads a JSON list or words', () => {
    for (const tags of ['["1.2.0","1.3.0"]', '1.2.0 1.3.0', '1.2.0, 1.3.0\n']) {
      assert.deepEqual(named(tags).lines.slice(1), [
        '`1.3.0`: 1 high',
        ':white_check_mark: Nothing found in `1.2.0`.',
      ]);
    }
  });

  it('alerts when there is no name', () => {
    for (const tags of ['', '[]', ' ']) {
      const result = named(tags);
      assert.equal(result.produced, false);
      assert.deepEqual(texts(result), ['alert: no Demo report']);
      assert.match(result.lines.join('\n'), /^:x: No name says what was scanned/u);
    }
  });

  it('refuses what could be a path', () => {
    for (const tags of ['../1.2.0', '["a/b"]', '["a b"]', '[1]', '["a"', '.hidden']) {
      assert.throws(() => named(tags), {
        name: 'ShapeError',
        message: /config\.parts\[0\]\.names/u,
      });
    }
  });

  it('needs a place for the name in the path', () => {
    assert.throws(
      () => named('1.2.0', { file: 'demo.json' }),
      /file has no \{name\} for the names/u,
    );
  });
});

describe('the options of a report part', () => {
  it('refuses what does not fit together', () => {
    const files = [{ name: 'web', file: 'web.json' }];
    const refused: readonly (readonly [object, RegExp])[] = [
      [{ format: 'other' }, /format is not one of demo, broken/u],
      [{ file: undefined }, /has no file/u],
      [{ files }, /has files together with file or names/u],
      [{ file: undefined, files, names: 'a' }, /has files together with file or names/u],
      [{ file: undefined, files: [] }, /files has no file/u],
      [{ file: undefined, files: [{ file: 'web.json' }] }, /files\[0\] has no name/u],
      [{ file: undefined, files: [{ ...files[0], tag: 1 }] }, /unknown keys: tag/u],
      [{ format: 'broken', strict: true }, /unknown keys: strict/u],
    ];
    for (const [options, message] of refused) {
      assert.throws(() => single(NOTHING, options), { name: 'ShapeError', message });
    }
  });

  it('takes the options of its format', () => {
    assert.equal(single(NOTHING, { strict: true, public: true }).produced, true);
  });
});
