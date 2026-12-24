import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { finding, FORMATS, GIVEN, reportFile } from '#slack-notify-test/invented';
import { type Given, messageContext } from '#slack-notify-test/fakes';
import type { SlackPayload } from '#slack-notify/blocks';
import type { Finding } from '#slack-notify/finding';
import { compose, type Message, type Post } from '#slack-notify/message';
import { securityScanWith } from '#slack-notify/messages/security-scan';
import { reportPart } from '#slack-notify/parts/report';
import { Shape } from '#slack-notify/shape';

const TYPES = { report: reportPart(FORMATS), given: GIVEN };
const PART = { type: 'report', title: 'Demo', format: 'demo', file: 'demo.json' };
const LEAK = {
  type: 'given',
  title: 'Leaks',
  result: {
    phrases: [{ level: 'alert', text: '1 leak' }],
    lines: [':rotating_light: 1 leak.'],
    lists: [{ title: '*Leaks*', lines: ['• `a.txt`'], max: 5 }],
  },
};
const QUEUE = { type: 'given', title: 'Queue', result: { produced: null } };
const MANUAL = { GITHUB_EVENT_NAME: 'workflow_dispatch' };

const HIGH = finding({ ids: ['HIGH-1'], package: 'a-lib' });
const HIGH_UNFIXED = finding({ ids: ['HIGH-2'], package: 'b-lib', fix: null });
const LOW = finding({ ids: ['LOW-1'], package: 'c-lib', severity: 'LOW' });
const UNRATED = finding({ ids: ['NEW-1'], package: 'd-lib', severity: 'UNKNOWN' });

function build(options: object, given: Given = {}): Message {
  const config = new Shape({ title: 'Weekly scan', parts: [PART], ...options }, 'config');
  return securityScanWith(TYPES)(config, messageContext(given));
}

/** The message about `findings` in one report. */
function scan(findings: readonly Finding[], options: object = {}, given: Given = {}): Post {
  const files = { 'demo.json': reportFile(findings), ...given.files };
  return posted(build(options, { ...given, files }));
}

function posted(message: Message): Post {
  assert.ok(message.kind === 'post', 'nothing is posted');
  return message;
}

function payloadOf({ content }: Post): SlackPayload {
  return compose(content);
}

/** Every mrkdwn text of the message except the footer. */
function sections(message: Post): readonly string[] {
  return payloadOf(message).blocks.flatMap((block) => {
    if (block.type !== 'section') {
      return [];
    }
    return 'text' in block ? [block.text.text] : block.fields.map(({ text }) => text);
  });
}

function phrasesOf(message: Post): string {
  return message.content.opening.join('\n').replace(/^[^:]*:?.*?\*: /u, '');
}

function listOf(message: Post, index = 0): readonly string[] {
  return message.content.lists?.[index]?.lines ?? [];
}

describe('the jobs in needs', () => {
  it('alerts for one that did not pass and whose result nothing has', () => {
    const needs = { audit: { result: 'failure', outputs: { count: '0' } } };
    for (const options of [{}, { parts: [{ ...PART, note: '{needs.audit.outputs.count}' }] }]) {
      const message = scan([], options, { needs });
      assert.deepEqual([message.level, message.complete], ['alert', false]);
      assert.deepEqual(message.content.opening, ['*Weekly scan*: the audit job failed.']);
    }
    const cancelled = scan([HIGH], {}, { needs: { audit: { result: 'cancelled' } } });
    assert.equal(phrasesOf(cancelled), '1 HIGH/CRITICAL finding; the audit job was cancelled.');
  });

  it('leaves the others to the part that has their result', () => {
    const needs = { audit: { result: 'failure', outputs: { scan: 'success' } } };
    const named = [
      { note: 'The audit {needs.audit.ended}.' },
      { note: '{needs.audit.result}' },
      { step: 'needs.audit.outputs.scan' },
    ];
    for (const options of named) {
      const given = { needs, files: { 'demo.json': reportFile([]) } };
      assert.equal(build({ parts: [{ ...PART, ...options }] }, given).kind, 'nothing');
    }
    for (const result of ['success', 'skipped']) {
      const given = { needs: { audit: { result } }, files: { 'demo.json': reportFile([]) } };
      assert.equal(build({}, given).kind, 'nothing');
    }
  });
});

describe('the opening', () => {
  it('has a header for an alert', () => {
    const message = scan([HIGH]);
    assert.equal(message.level, 'alert');
    assert.equal(message.content.header, ':rotating_light: Security alert: octo/example (main)');
    assert.equal(
      message.content.text,
      ':rotating_light: Security alert: Weekly scan of octo/example (main): ' +
        '1 HIGH/CRITICAL finding.',
    );
    assert.deepEqual(sections(message), [
      '*Weekly scan*: 1 HIGH/CRITICAL finding.',
      '*Demo*\n:rotating_light: 1 high: 1 with a fix.',
      '*1 finding*, worst first\n• *HIGH* HIGH-1 `a-lib` 1.0.0 — fix: 1.0.1 — _Demo_',
    ]);
  });

  it('has no header for a notice', () => {
    const message = scan([LOW]);
    assert.equal(message.level, 'notice');
    assert.equal(message.content.header, null);
    assert.deepEqual(message.content.opening, [
      ':information_source: *Security notice: Weekly scan of octo/example (main)*: ' +
        '1 finding below HIGH.',
    ]);
  });

  it('names the branch of the configuration, with what a branch can hold', () => {
    const message = scan([HIGH], { branch: '{env.BRANCH}' }, { env: { BRANCH: '<!here>&*x*' } });
    assert.match(message.content.header ?? '', /octo\/example \(<!here>&\*x\*\)$/u);
    assert.match(message.content.text, /octo\/example \(&lt;!here&gt;&amp;∗x∗\): /u);
  });

  it('pings the people of the configuration, for an alert only', () => {
    const mentions = { mentions: 'U0123ABCD' };
    assert.match(scan([HIGH], mentions).content.opening.join('\n'), / <@U0123ABCD>$/u);
    assert.doesNotMatch(scan([LOW], mentions).content.opening.join('\n'), /<@/u);
  });
});

describe('a scan that found nothing', () => {
  it('posts nothing', () => {
    const files = { 'demo.json': reportFile([]) };
    assert.equal(build({}, { files }).kind, 'nothing');
    assert.equal(build({}, { files, env: MANUAL }).kind, 'nothing');
    assert.equal(build({ post: 'manual' }, { files }).kind, 'nothing');
  });

  it('can be posted for a run by hand, or always', () => {
    for (const message of [
      scan([], { post: 'manual' }, { env: MANUAL }),
      scan([], { post: 'always' }),
    ]) {
      assert.equal(message.level, 'ok');
      assert.equal(message.complete, true);
      assert.deepEqual(sections(message), [
        ':white_check_mark: *Weekly scan of octo/example (main)*: nothing found.',
        '*Demo*\n:white_check_mark: Nothing found.',
      ]);
    }
  });
});

describe('a run without a result', () => {
  it('says that the scan failed', () => {
    const message = posted(build({ parts: [PART, { ...PART, title: 'Other' }, QUEUE] }));
    assert.equal(message.level, 'alert');
    assert.equal(message.complete, false);
    assert.equal(
      message.content.header,
      ':rotating_light: Security alert: the weekly scan of octo/example (main) failed',
    );
    assert.equal(
      message.content.opening[0],
      '*<https://github.com/octo/example/actions/runs/42|The run> gave no result of any scan*, ' +
        'which is not a clean one: no Demo report; no Other report.',
    );
    const field = '*Demo*\n:x: There is no report, which is not a clean result.';
    assert.equal(sections(message)[1], field);
  });

  it('is not a clean one when every scan was skipped', () => {
    const message = posted(build({ parts: [{ ...PART, skip: 'no token' }, QUEUE] }));
    assert.equal(message.level, 'alert');
    assert.match(message.content.text, /failed: every scan was skipped\.$/u);
  });

  it('is an alert like others when one scan gave a result', () => {
    const missing = { ...PART, title: 'Other', file: 'other.json' };
    const message = scan([], { parts: [PART, missing] });
    assert.equal(message.complete, false);
    assert.equal(message.content.header, ':rotating_light: Security alert: octo/example (main)');
    assert.equal(phrasesOf(message), 'no Other report.');
  });

  it('is nothing to say when no part is a scan', () => {
    assert.equal(build({ parts: [QUEUE] }).kind, 'nothing');
    assert.equal(posted(build({ parts: [QUEUE], post: 'always' })).level, 'ok');
  });
});

/** The level of the message about `findings` and why it is posted. */
function said(options: object, ...findings: readonly Finding[]): string {
  const message = scan(findings, options);
  return `${message.level}: ${phrasesOf(message)}`;
}

describe('which findings alert', () => {
  it('alerts from HIGH and has a phrase for each reason', () => {
    assert.equal(
      said({}, HIGH, HIGH_UNFIXED, LOW, UNRATED),
      'alert: 2 HIGH/CRITICAL findings; 1 finding below HIGH; 1 finding that nobody rated.',
    );
  });

  it('can have a notice of a severe finding without a fix', () => {
    const options = { 'alert-from-without-fix': 'CRITICAL' };
    assert.equal(said(options, HIGH_UNFIXED), 'notice: 1 HIGH/CRITICAL finding with no fix yet.');
    assert.equal(said(options, { ...HIGH_UNFIXED, severity: 'CRITICAL' }).slice(0, 5), 'alert');
  });

  it('can only count less severe findings', () => {
    const options = { 'notice-from': 'HIGH', post: 'always' };
    const message = scan([LOW], options);
    assert.equal(message.level, 'ok');
    assert.deepEqual(sections(message), [
      ':white_check_mark: *Weekly scan of octo/example (main)*: ' +
        'no finding from HIGH up, 1 below.',
      '*Demo*\n:white_check_mark: 1 low: 1 with a fix.',
    ]);
    const files = { 'demo.json': reportFile([LOW]) };
    assert.equal(build({ 'notice-from': 'HIGH' }, { files }).kind, 'nothing');
  });

  it('follows the level of a scanner', () => {
    assert.equal(said({}, { ...LOW, level: 'alert' }), 'alert: 1 finding to fix.');
    assert.equal(
      said({}, HIGH, { ...UNRATED, level: 'alert' }),
      'alert: 1 HIGH/CRITICAL finding; 1 other finding to fix.',
    );
    assert.equal(said({}, { ...HIGH, level: 'notice' }), 'notice: 1 finding to review.');
    assert.equal(
      said({}, { ...UNRATED, level: 'notice' }, UNRATED),
      'notice: 1 finding to review.',
    );
  });

  it('refuses another severity', () => {
    for (const key of ['alert-from-without-fix', 'notice-from']) {
      assert.throws(
        () => said({ [key]: 'UNKNOWN' }),
        new RegExp(`config\\.${key} is not one of`, 'u'),
      );
    }
  });
});

describe('the findings of several parts', () => {
  const OTHER = { ...PART, title: 'Other', file: 'other.json' };

  it('are one list, where a problem that two scanners found is one line', () => {
    const other = { ...HIGH, ids: ['ALIAS-1', 'HIGH-1'], severity: 'CRITICAL' as const };
    const message = scan(
      [LOW, HIGH],
      { parts: [PART, OTHER] },
      { files: { 'other.json': reportFile([other]) } },
    );
    assert.equal(phrasesOf(message), '1 HIGH/CRITICAL finding; 1 finding below HIGH.');
    assert.deepEqual(listOf(message), [
      '• *CRITICAL* HIGH-1 `a-lib` 1.0.0 — fix: 1.0.1 — _Demo; Other_',
      '• *LOW* LOW-1 `c-lib` 1.0.0 — fix: 1.0.1 — _Demo_',
    ]);
    // Each part shows what it reported itself.
    assert.ok(sections(message).includes('*Demo*\n:rotating_light: 1 high, 1 low: 2 with a fix.'));
    assert.ok(sections(message).includes('*Other*\n:rotating_light: 1 critical: 1 with a fix.'));
  });

  it('lists what alerts first, and what has no severity on its own', () => {
    const decided = { ...LOW, ids: ['LOW-2'], level: 'alert' as const };
    const secret = { ...UNRATED, ids: ['KEY-1'], level: 'alert' as const };
    const warning = { ...UNRATED, ids: ['WARN-1'], level: 'notice' as const };
    const message = scan([UNRATED, HIGH_UNFIXED, decided, warning, secret], {
      'alert-from-without-fix': 'CRITICAL',
    });
    assert.deepEqual(
      message.content.lists?.map(({ title }) => title),
      [
        '*1 finding* without a severity, to fix',
        '*2 findings*, worst first',
        '*2 findings* without a severity, to review by hand',
      ],
    );
    assert.match(listOf(message).join('\n'), /^• \*TO FIX\* KEY-1/u);
    assert.match(listOf(message, 1).join('\n'), /LOW-2.*\n.*HIGH-2/u);
    assert.match(listOf(message, 2).join('\n'), /\*UNKNOWN\* NEW-1.*\n.*\*TO REVIEW\* WARN-1/u);
  });

  it('has a line for each package on request, and the limit counts those', () => {
    const second = finding({ ids: ['HIGH-3'], package: 'a-lib', fix: '1.9' });
    const options = { 'list-by': 'package', 'max-findings': 2 };
    const list = listOf(scan([HIGH, HIGH_UNFIXED, second], options));
    assert.equal(list.length, 2);
    assert.match(list[0] ?? '', /`a-lib` .* 2 findings: HIGH-1, HIGH-3/u);
    assert.throws(() => scan([], { 'list-by': 'file' }), /list-by is not one of finding, package/u);
  });

  it('shows some of many, and links the reports', () => {
    const many = Array.from({ length: 12 }, (_none, index) => ({ ...HIGH, ids: [`ID-${index}`] }));
    const list = sections(scan(many)).at(-1) ?? '';
    const run = 'https://github.com/octo/example/actions/runs/42';
    assert.ok(list.startsWith(`*12 findings*, worst first. <${run}|The run> has the reports\n`));
    assert.equal(list.split('\n').length, 12);
    assert.ok(list.endsWith('\n…and 2 more.'));
    const all = sections(scan(many, { 'max-findings': 12 })).at(-1) ?? '';
    assert.ok(all.startsWith('*12 findings*, worst first\n'));
    assert.equal(all.split('\n').length, 13);
  });
});

describe('the parts of a message', () => {
  it('come in the order of the configuration, with their phrases and lists', () => {
    const before = scan([HIGH], { parts: [LEAK, PART] });
    assert.equal(phrasesOf(before), '1 leak; 1 HIGH/CRITICAL finding.');
    assert.match(sections(before).at(-1) ?? '', /^\*1 finding\*/u);
    const after = scan([HIGH], { parts: [PART, LEAK] });
    assert.equal(phrasesOf(after), '1 HIGH/CRITICAL finding; 1 leak.');
    assert.match(sections(after).at(-1) ?? '', /^\*Leaks\*/u);
  });

  it('can have groups', () => {
    const message = scan([HIGH], { parts: [{ ...PART, group: 'Packages' }, LEAK] });
    assert.deepEqual(
      message.content.groups?.map(({ title }) => title),
      ['Packages', ''],
    );
  });

  it('say what to do, only when there is something to do', () => {
    const parts = [{ ...PART, 'when-found': 'Update it.', 'when-failed': 'Run it again.' }];
    assert.match(sections(scan([HIGH], { parts }))[1] ?? '', /fix\.\nUpdate it\.$/u);
    const failed = posted(build({ parts }));
    assert.match(sections(failed)[1] ?? '', /result\.\nRun it again\.$/u);
  });
});

describe('a job that failed', () => {
  const PARTS = [{ ...PART, job: 'scan' }];
  const NEEDS = { scan: { result: 'failure', outputs: {} } };

  it('is explained by a finding that alerts', () => {
    const message = scan([HIGH], { parts: PARTS }, { needs: NEEDS });
    assert.equal(phrasesOf(message), '1 HIGH/CRITICAL finding.');
    assert.equal(message.complete, true);
    assert.match(sections(message)[1] ?? '', /:x: The scan job failed\.$/u);
  });

  it('is not explained by one that does not alert, or that is accepted', () => {
    const accept = [{ id: 'HIGH-1', until: '2027-06-30', reason: 'not used' }];
    for (const message of [
      scan([LOW], { parts: PARTS }, { needs: NEEDS }),
      scan([HIGH], { parts: PARTS, accept }, { needs: NEEDS }),
      scan([], { parts: PARTS }, { needs: NEEDS }),
    ]) {
      assert.equal(message.level, 'alert');
      assert.equal(message.complete, false);
      assert.match(phrasesOf(message), /^the scan job failed/u);
    }
  });
});

describe('accepted findings', () => {
  const CUT_SHORT = { level: 'alert', text: 'cut short', failed: true };
  const ENTRY = { id: 'high-1', package: 'a-lib', until: '2027-06-30', reason: 'not <used>' };
  const accepted = (entry: object, ...findings: readonly Finding[]): Post =>
    scan(findings, { accept: [{ ...ENTRY, ...entry }] });

  it('are a notice with the reason and the last day', () => {
    const message = accepted({ owner: 'Octo Cat', slack: 'U0123ABCD' }, HIGH);
    assert.equal(message.level, 'notice');
    assert.equal(phrasesOf(message), '1 accepted finding.');
    assert.deepEqual(sections(message).slice(1), [
      '*Demo*\n:information_source: 1 accepted until a date.',
      '*Accepted findings*\n:white_check_mark: `high-1` `a-lib` until 2027-06-30 ' +
        '(171 days left): not &lt;used&gt; — Octo Cat _(HIGH HIGH-1; Demo)_',
    ]);
  });

  it('say what they are, with a link to the advisory', () => {
    const url = 'https://example.com/high-1';
    const [line] = listOf(accepted({}, { ...HIGH, title: 'Reads *any* file', url }));
    assert.ok(line?.endsWith(`_(HIGH <${url}|HIGH-1> Reads ∗any∗ file; Demo)_`), line);
  });

  it('leave the field with what its own part says of the others', () => {
    const second = { ...PART, title: 'Second', file: 'second.json' };
    const files = { 'second.json': reportFile([{ ...HIGH, severity: 'LOW' }, UNRATED]) };
    const accept = [{ id: 'NEW-1', reason: 'not used', until: '2027-06-30' }];
    const message = scan([HIGH], { parts: [PART, second], accept }, { files });
    const field = '*Second*\n:rotating_light: 1 low: 1 with a fix. 1 accepted until a date.';
    assert.equal(sections(message)[2], field);
  });

  it('are still in the counts of each of several reports, and the field says so', () => {
    const { file: _file, ...several } = PART;
    const reports = [
      { name: 'web', file: 'demo.json' },
      { name: 'api', file: 'api.json' },
    ];
    const files = { 'api.json': reportFile([]) };
    const parts = [{ ...several, files: reports }];
    const [, field] = sections(scan([HIGH], { accept: [ENTRY], parts }, { files }));
    const [, counts, ...lines] = field?.split('\n') ?? [];
    const expected = '1 accepted until a date, still counted in the lines below.';
    assert.equal(counts, `:information_source: ${expected}`);
    assert.match(lines[0] ?? '', /^`web`.*: 1 high$/u);
  });

  it('do not hide the others', () => {
    const message = accepted({}, HIGH, HIGH_UNFIXED);
    assert.equal(message.level, 'alert');
    assert.equal(phrasesOf(message), '1 HIGH/CRITICAL finding; 1 accepted finding.');
    assert.equal(listOf(message).length, 1);
    const field = '*Demo*\n:rotating_light: 1 high: 1 with no fix yet. 1 accepted until a date.';
    assert.equal(sections(message)[1], field);
  });

  it('are accepted in the package, the version and the report of the entry only', () => {
    const inOther = { ...HIGH, package: 'e-lib', fix: '9.0.0' };
    assert.equal(accepted({}, HIGH, inOther).level, 'alert');
    assert.equal(accepted({ package: '' }, HIGH, inOther).level, 'notice');
    const sameFix = accepted({}, { ...HIGH, package: 'e-lib' }, HIGH);
    assert.equal(phrasesOf(sameFix), '1 HIGH/CRITICAL finding; 1 accepted finding.');
    assert.equal(accepted({ version: '1.0.0' }, HIGH).level, 'notice');
    assert.equal(accepted({ version: '1.0.0' }, { ...HIGH, installed: ['1.1.0'] }).level, 'alert');
    assert.equal(accepted({ report: 'web' }, HIGH).level, 'alert');
  });

  it('hold on the last day, say when it is near, and alert after it', () => {
    const today = accepted({ until: '2027-01-10', slack: 'U0123ABCD' }, HIGH);
    assert.equal(today.level, 'notice');
    assert.equal(phrasesOf(today), '1 accepted finding; 1 accept entry ending within 30 days.');
    assert.match(sections(today).at(-1) ?? '', /:hourglass:.*\(ends today\).* — <@U0123ABCD>/u);
    const late = accepted({ until: '2027-01-09' }, HIGH);
    assert.equal(
      phrasesOf(late),
      '1 HIGH/CRITICAL finding; 1 accept entry expired or without a finding.',
    );
    assert.match(sections(late).at(-1) ?? '', /:x:.*\(ended 1 day ago\)/u);
  });

  it('alert when an entry matches no finding any more', () => {
    const message = accepted({});
    assert.equal(message.level, 'alert');
    assert.equal(phrasesOf(message), '1 accept entry expired or without a finding.');
    assert.match(sections(message).at(-1) ?? '', /:x:.*\(171 days left, matches no finding\)/u);
  });

  it('are not called unused while a scan has no full result', () => {
    const missing = { ...PART, title: 'Other', file: 'other.json' };
    const cut = { type: 'given', title: 'Cut', result: { phrases: [CUT_SHORT] } };
    const needs = { scan: { result: 'cancelled' } };
    const others = [missing, { ...missing, skip: 'no token' }, cut, { ...PART, job: 'scan' }];
    for (const other of others) {
      const message = scan([HIGH_UNFIXED], { accept: [ENTRY], parts: [PART, other] }, { needs });
      assert.doesNotMatch(phrasesOf(message), /accept entry/u);
      assert.match(sections(message).at(-1) ?? '', /:white_check_mark: `high-1`/u);
    }
  });

  it('are called unused after a full scan, also when something else failed or was skipped', () => {
    const queue = { ...QUEUE, result: { produced: null, phrases: [CUT_SHORT] } };
    const needs = { scan: { result: 'failure' } };
    for (const other of [queue, { ...QUEUE, skip: 'nothing to count' }]) {
      const parts = [{ ...PART, job: 'scan' }, other];
      assert.match(
        phrasesOf(scan([], { accept: [ENTRY], parts }, { needs })),
        /1 accept entry expired or without a finding/u,
      );
    }
  });

  it('can be only counted, and then an entry without a finding is fine', () => {
    const count = (days: object, ...findings: readonly Finding[]): Post =>
      scan(findings, {
        accept: [{ ...ENTRY, ...days }, UNUSED],
        accepted: 'count',
        'notice-from': 'MEDIUM',
        post: 'always',
      });
    const UNUSED = { ...ENTRY, id: 'GONE-1' };
    const message = count({}, HIGH);
    assert.equal(message.level, 'ok');
    assert.equal(phrasesOf(message), 'no open finding, 1 accepted.');
    const field = '*Demo*\n:white_check_mark: 1 accepted until a date.';
    assert.deepEqual(sections(message).slice(1), [field]);
    const both = count({}, HIGH, LOW);
    assert.equal(phrasesOf(both), 'no open finding from MEDIUM up, 1 below, 1 accepted.');
    assert.equal(phrasesOf(count({}, HIGH, HIGH_UNFIXED)), '1 HIGH/CRITICAL finding.');
    const near = count({ until: '2027-01-10' }, HIGH);
    assert.equal(phrasesOf(near), '1 accept entry ending within 30 days.');
    assert.match(sections(near).at(-1) ?? '', /^\*Accepted findings\*\n:hourglass: [^\n]*$/u);
    const late = '1 HIGH/CRITICAL finding; 1 accept entry expired or without a finding.';
    assert.equal(phrasesOf(count({ until: '2027-01-09' }, HIGH)), late);
    assert.equal(scan([HIGH], { accept: [ENTRY], accepted: 'notice' }).level, 'notice');
    assert.throws(() => scan([HIGH], { accepted: 'list' }), /config\.accepted is not one of/u);
  });

  it('can be in a file', () => {
    const files = { 'accept.json': JSON.stringify([ENTRY]) };
    assert.equal(scan([HIGH], { accept: 'accept.json' }, { files }).level, 'notice');
    const env = { RUNNER_TEMP: 'temp' };
    const inTemp = { 'temp/accept.json': JSON.stringify([ENTRY]) };
    const accept = '{env.RUNNER_TEMP}/accept.json';
    assert.equal(scan([HIGH], { accept }, { env, files: inTemp }).level, 'notice');
  });

  it('are not accepted when the file cannot be read, and that alerts', () => {
    const contents = [
      undefined,
      { why: 'it is a link' },
      'private',
      JSON.stringify([{ ...ENTRY, reason: '' }]),
    ];
    const whys = [
      'there is no file',
      'it is a link',
      'accept is not JSON',
      'accept[0].reason is empty',
    ];
    contents.forEach((content, index) => {
      const files = content === undefined ? {} : { 'accept.json': content };
      const message = scan([HIGH], { accept: 'accept.json' }, { files });
      assert.equal(message.complete, false);
      assert.deepEqual(message.gaps, ['The accept list cannot be read']);
      assert.equal(scan([], { accept: 'accept.json' }, { files }).level, 'alert');
      assert.equal(
        phrasesOf(message),
        '1 HIGH/CRITICAL finding; an accept list that cannot be read.',
      );
      const expected = `*Accepted findings*\n:x: The list cannot be read: ${whys[index]}.`;
      assert.equal(sections(message).at(-1), expected);
    });
  });

  it('need a reason and a day in the configuration', () => {
    assert.throws(() => accepted({ reason: ' ' }), /config\.accept\[0\]\.reason is empty/u);
    assert.throws(() => accepted({ until: '2027-02-30' }), /until is not a day such as/u);
    assert.throws(() => accepted({ slack: 'octocat' }), /slack is not the ID of a Slack user/u);
    assert.throws(() => accepted({ severity: 'LOW' }), /unknown keys: severity/u);
  });
});

describe('the parts and jobs without a full result', () => {
  const OTHER = { ...PART, title: 'Other', file: 'other.json' };

  it('are named for the log, without what a report says', () => {
    const parts = [PART, OTHER, { ...PART, title: 'Third', job: 'audit' }];
    const files = { 'other.json': reportFile([], { incomplete: 'private.lock was not read' }) };
    const needs = { audit: { result: 'cancelled' }, image: { result: 'failure' } };
    assert.deepEqual(scan([LOW], { parts }, { files, needs }).gaps, [
      'Other: an incomplete Other report',
      'Third: the audit job was cancelled',
      'The image job failed',
    ]);
    assert.deepEqual(scan([HIGH]).gaps, []);
  });
});

describe('the job summary', () => {
  const PUBLIC = { ...PART, public: true };
  const OTHER = { ...PART, title: 'Other', file: 'other.json' };

  it('has counts and no finding, unless the part is public', () => {
    const message = scan([HIGH]);
    assert.match(message.summary ?? '', /\*\*Demo\*\*\n:rotating_light: 1 high/u);
    assert.doesNotMatch(message.summary ?? '', /HIGH-1|a-lib/u);
    assert.match(scan([HIGH], { parts: [PUBLIC] }).summary ?? '', /HIGH\\?-1 `a-lib` 1\.0\.0/u);
  });

  it('has the groups and the worst findings first', () => {
    const many = Array.from({ length: 201 }, (_none, index) => ({ ...LOW, ids: [`ID-${index}`] }));
    const parts = [{ ...PUBLIC, group: 'Packages' }];
    const lines = (scan([...many, HIGH], { parts }).summary ?? '').split('\n\n');
    assert.equal(lines[1], '**Packages**');
    assert.match(lines[3] ?? '', /a-lib/u);
    assert.equal(lines.length, 204);
    assert.equal(lines.at(-1), '…and 2 more.');
    const allowed = scan(many.slice(1), { parts: [PUBLIC] }).summary ?? '';
    assert.doesNotMatch(allowed, /more\.|\*\*\*\*/u);
  });

  it('has what alerts before what is worse but does not', () => {
    const decided = { ...LOW, level: 'alert' as const };
    const unfixed = Array.from({ length: 200 }, (_none, index) => ({
      ...HIGH_UNFIXED,
      ids: [`ID-${index}`],
    }));
    const options = { parts: [PUBLIC], 'alert-from-without-fix': 'CRITICAL' };
    const lines = (scan([...unfixed, decided], options).summary ?? '').split('\n\n');
    assert.match(lines[2] ?? '', /c-lib/u);
  });

  it('has no finding that a private part reports too', () => {
    const message = scan(
      [HIGH, LOW],
      { parts: [PUBLIC, OTHER] },
      { files: { 'other.json': reportFile([HIGH]) } },
    );
    assert.doesNotMatch(message.summary ?? '', /a-lib/u);
    assert.match(message.summary ?? '', /c-lib/u);
  });

  it('has every line of a list of a public part, and none of the others', () => {
    const lines = Array.from(
      { length: 7 },
      (_none, index) => `• <https://a.b/${index}|PR ${index}>`,
    );
    const list = { title: '*Queue*', lines, max: 5 };
    const open = { ...QUEUE, public: true, result: { ...QUEUE.result, lists: [list] } };
    const message = scan([HIGH], { parts: [PART, LEAK, open] });
    const summary = (message.summary ?? '').split('\n\n');
    assert.deepEqual(summary.slice(-8, -5), [
      '**Queue**',
      '• [PR 0](<https://a.b/0>)',
      '• [PR 1](<https://a.b/1>)',
    ]);
    assert.equal(summary.at(-1), '• [PR 6](<https://a.b/6>)');
    assert.doesNotMatch(message.summary ?? '', /a\.txt|a-lib/u);
  });
});

describe('the options of the message', () => {
  it('refuses what it does not know', () => {
    const refused: readonly (readonly [object, RegExp])[] = [
      [{ severity: 'HIGH' }, /config has unknown keys: severity/u],
      [{ title: '' }, /config\.title is empty/u],
      [{ parts: [] }, /config\.parts has no part/u],
      [{ parts: [{ type: 'other' }] }, /config\.parts\[0\]\.type is not one of report, given/u],
      [{ post: 'never' }, /config\.post is not one of findings, manual, always/u],
      [{ 'max-findings': -1 }, /max-findings is not a whole number/u],
      [{ parts: [{ ...PART, public: 'yes' }] }, /public is not true or false/u],
    ];
    for (const [options, message] of refused) {
      assert.throws(() => scan([HIGH], options), { name: 'ShapeError', message });
      const files = { 'demo.json': reportFile([]) };
      assert.throws(() => build(options, { files }), { name: 'ShapeError', message });
    }
  });
});
