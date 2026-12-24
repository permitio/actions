import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { messageContext } from '#slack-notify-test/fakes';
import type { Post } from '#slack-notify/message';
import { checks } from '#slack-notify/messages/checks';
import { Shape } from '#slack-notify/shape';

type Option = Readonly<Record<string, unknown>>;

interface Given {
  /** How each job ended, by its ID. */
  readonly jobs?: Readonly<Record<string, string>>;
  readonly outputs?: Readonly<Record<string, string>>;
  readonly event?: string;
}

function build(option: Option, { jobs = {}, outputs = {}, event = 'schedule' }: Given = {}) {
  const needs = Object.fromEntries(
    Object.entries(jobs).map(([id, result]) => [id, { result, outputs }]),
  );
  const context = messageContext({ needs, env: { GITHUB_EVENT_NAME: event } });
  return checks(new Shape({ title: 'CI', ...option }, 'config'), context);
}

function post(option: Option, given: Given): Post {
  const message = build(option, given);
  assert.equal(message.kind, 'post');
  return message;
}

const DETAILS = "The run's log has the details.";
const NOT_CLEAN = "Without a full result this is not a clean one: the run's log says why.";
const TIME_LIMIT = 'A job that hits its time limit ends cancelled.';
const DRIFT = { type: 'check', title: 'Spec', result: '{needs.drift.outputs.exit}' };

describe('checks of jobs', () => {
  it('names each job that did not pass, and how it ended', () => {
    const jobs = { lint: 'success', test: 'failure', build: 'cancelled', deploy: 'skipped' };
    const { content, level, complete, what } = post({}, { jobs });
    assert.equal(level, 'alert');
    assert.equal(complete, false);
    assert.equal(what, 'the alert of the checks');
    assert.equal(content.header, ':rotating_light: CI failed: octo/example (main)');
    const ended = '`test` failed; `build` was cancelled; `deploy` did not run.';
    const why = `${ended} ${TIME_LIMIT} ${NOT_CLEAN}`;
    assert.deepEqual(content.opening, [`*CI failed* in octo/example (main): ${why}`]);
    assert.equal(content.text, `:rotating_light: CI failed in octo/example (main): ${why}`);
    assert.deepEqual(content.groups, []);
    assert.deepEqual(content.lists, []);
    assert.deepEqual(content.closing, []);
  });

  it('says in the header how they ended together', () => {
    const cases: readonly (readonly [Record<string, string>, string, boolean])[] = [
      [{ a: 'failure' }, 'failed', true],
      [{ a: 'failure', b: 'failure' }, 'failed', true],
      [{ a: 'skipped', b: 'cancelled' }, 'ended cancelled', false],
      [{ a: 'success', b: 'skipped' }, 'did not run', false],
    ];
    for (const [jobs, how, isComplete] of cases) {
      const { content, complete } = post({}, { jobs });
      assert.equal(content.header, `:rotating_light: CI ${how}: octo/example (main)`);
      assert.equal(complete, isComplete);
      assert.ok(content.text.endsWith(isComplete ? DETAILS : NOT_CLEAN));
    }
  });

  it('looks only at the jobs in the option', () => {
    const jobs = { gate: 'success', other: 'failure' };
    assert.equal(build({ jobs: ['gate'] }, { jobs }).kind, 'nothing');
    const { content } = post({ jobs: ['other'] }, { jobs });
    assert.match(content.text, /: `other` failed\. /u);
  });

  it('accepts a skipped job only when the option says so', () => {
    const jobs = { build: 'success', deploy: 'skipped' };
    assert.equal(build({ 'allow-skipped': true }, { jobs }).kind, 'nothing');
    assert.equal(build({ 'allow-skipped': false }, { jobs }).kind, 'post');
    const { content } = post({ 'allow-skipped': true }, { jobs: { ...jobs, build: 'failure' } });
    assert.match(content.text, /: `build` failed\. The run/u);
  });

  it('refuses options that check nothing or name what is not there', () => {
    const jobs = { build: 'success' };
    const refused: readonly (readonly [Option, Given, RegExp])[] = [
      [{}, {}, /^config has no parts, and needs has no job$/u],
      [{ jobs: [] }, { jobs }, /^config has no parts, and needs has no job$/u],
      [{ jobs: ['test'] }, { jobs }, /^needs has no job "test"\./u],
      [{ parts: [] }, { jobs }, /^config\.parts has no part$/u],
      [{ parts: [{ type: 'other' }] }, { jobs }, /\.type is not one of check, job$/u],
      [
        { parts: [DRIFT, { type: 'job', title: 'Build', job: 'build', public: true }] },
        { jobs },
        /^config\.parts\[1\]\.public does not apply: this message writes no job summary$/u,
      ],
      [{ post: 'never' }, { jobs }, /^config\.post is not one of problems, manual, always$/u],
      [{ job: 'build' }, { jobs }, /^config has unknown keys: job$/u],
      [{ title: ' ' }, { jobs }, /^config\.title is empty$/u],
      [{ mentions: 'octocat' }, { jobs: { build: 'failure' } }, /^config\.mentions has something/u],
      [{}, { jobs: { build: 'neutral' } }, /^needs\.build\.result is not one of success/u],
    ];
    for (const [option, given, message] of refused) {
      assert.throws(() => build(option, given), { message });
    }
  });
});

describe('when checks that passed are posted', () => {
  const jobs = { build: 'success' };

  it('is never by default', () => {
    for (const event of ['schedule', 'workflow_dispatch']) {
      assert.deepEqual(build({}, { jobs, event }), {
        kind: 'nothing',
        why: 'Every check passed, so there is nothing to post.',
      });
    }
  });

  it('can be a run that a person started, or every run', () => {
    assert.equal(build({ post: 'manual' }, { jobs }).kind, 'nothing');
    assert.equal(build({ post: 'manual' }, { jobs, event: 'workflow_dispatch' }).kind, 'post');
    const { content, level, complete, what } = post({ post: 'always' }, { jobs });
    assert.equal(level, 'ok');
    assert.equal(complete, true);
    assert.equal(what, 'the result of the checks');
    assert.equal(content.header, null);
    assert.deepEqual(content.opening, [':white_check_mark: *CI passed* in octo/example (main).']);
    assert.equal(content.text, ':white_check_mark: CI passed in octo/example (main).');
  });

  it('is no condition for an alert', () => {
    for (const option of ['problems', 'manual', 'always']) {
      assert.equal(build({ post: option }, { jobs: { build: 'failure' } }).kind, 'post');
    }
  });
});

describe('checks with parts', () => {
  it('says what a check found, and that its job failed', () => {
    const { content, complete } = post(
      { title: 'API drift check', parts: [{ ...DRIFT, found: 'the live spec changed' }] },
      { jobs: { drift: 'failure' }, outputs: { exit: '1' } },
    );
    assert.equal(complete, true);
    assert.equal(
      content.header,
      ':rotating_light: API drift check found a problem: octo/example (main)',
    );
    assert.deepEqual(content.opening, [
      '*API drift check found a problem* in octo/example (main): ' +
        `the live spec changed; \`drift\` failed. ${DETAILS}`,
    ]);
    assert.deepEqual(content.groups, [
      {
        title: '',
        fields: [{ title: 'Spec', lines: [':rotating_light: The live spec changed.'] }],
      },
    ]);
  });

  it('alerts when a check found something in a job that passed', () => {
    const given = { jobs: { drift: 'success' }, outputs: { exit: '1' } };
    assert.equal(post({ parts: [DRIFT] }, given).level, 'alert');
  });

  it('did not complete when a check has no result, even in a job that passed', () => {
    const { content, complete } = post({ parts: [DRIFT] }, { jobs: { drift: 'success' } });
    assert.equal(complete, false);
    assert.equal(content.header, ':rotating_light: CI did not complete: octo/example (main)');
    assert.ok(content.text.endsWith(`: Spec gave no result. ${NOT_CLEAN}`));
  });

  it('is not clean when the job failed although its check passed', () => {
    const { content, complete } = post(
      { parts: [DRIFT] },
      { jobs: { drift: 'failure' }, outputs: { exit: '0' } },
    );
    assert.equal(complete, false);
    assert.equal(content.header, ':rotating_light: CI failed: octo/example (main)');
    const why = '`drift` failed, but every check that has a result passed.';
    assert.ok(content.text.endsWith(`: ${why} ${NOT_CLEAN}`));
  });

  it('puts a problem that was found before a check without a result', () => {
    const second = { type: 'check', title: 'Models', result: '{needs.drift.outputs.none}' };
    const { content, complete } = post(
      { parts: [second, DRIFT] },
      { jobs: { drift: 'failure' }, outputs: { exit: '1' } },
    );
    assert.equal(complete, false);
    assert.match(content.header ?? '', /CI found a problem/u);
    assert.match(content.text, /: Models gave no result; Spec found a problem; `drift` failed\. /u);
  });

  it('names a job once when a part says how it ended', () => {
    const parts = [
      { type: 'job', title: 'Build', job: 'build' },
      { type: 'job', title: 'Deployment', job: ['stage', 'deploy'] },
    ];
    const jobs = { build: 'success', stage: 'success', deploy: 'cancelled', lint: 'success' };
    const { content } = post({ parts }, { jobs });
    assert.equal(content.header, ':rotating_light: CI did not pass: octo/example (main)');
    assert.ok(content.text.endsWith(`: Deployment ended cancelled. ${TIME_LIMIT} ${NOT_CLEAN}`));
    const other = post({ parts }, { jobs: { ...jobs, lint: 'failure' } });
    assert.match(other.content.text, /: Deployment ended cancelled; `lint` failed\. /u);
  });

  it('has a full result when a job failed, with or without a part that says so', () => {
    const parts = [
      { type: 'job', title: 'Build', job: 'build' },
      { type: 'job', title: 'Upload', result: '{needs.build.outputs.exit}' },
    ];
    const cases: readonly (readonly [Option, string, string, boolean])[] = [
      [{}, 'failure', '', true],
      [{ parts: parts.slice(0, 1) }, 'failure', '', true],
      [{ parts: parts.slice(0, 1), jobs: [] }, 'failure', '', true],
      [{ parts }, 'success', 'failure', true],
      [{ parts: parts.slice(0, 1) }, 'cancelled', '', false],
      [{ parts }, 'failure', 'skipped', false],
      [{ parts: [...parts.slice(0, 1), DRIFT], jobs: ['build'] }, 'failure', '', false],
    ];
    for (const [option, result, exit, isComplete] of cases) {
      const { complete, content } = post(
        { ...option, 'when-failed': 'Run it again.' },
        { jobs: { build: result, drift: 'success' }, outputs: { exit } },
      );
      assert.equal(complete, isComplete);
      assert.ok(content.text.endsWith(isComplete ? DETAILS : NOT_CLEAN), content.text);
      assert.deepEqual(content.closing, ['Run it again.']);
    }
    const lint = post(
      { parts: parts.slice(0, 1) },
      { jobs: { build: 'success', lint: 'failure' } },
    );
    assert.equal(lint.complete, true);
  });

  it('still names the job of a part that was skipped', () => {
    const parts = [{ type: 'job', title: 'Deployment', job: 'deploy', skip: 'no token' }];
    const { content } = post({ parts }, { jobs: { deploy: 'failure' } });
    assert.match(content.text, /: `deploy` failed, but every check that has a result passed\. /u);
  });

  it('needs no job in needs, and can be a notice', () => {
    const parts = [{ type: 'check', title: 'Pins', result: '1', level: 'notice' }];
    const { content, level, complete, what } = post({ parts }, {});
    assert.equal(level, 'notice');
    assert.equal(complete, true);
    assert.equal(what, 'the notice of the checks');
    assert.equal(content.header, null);
    assert.deepEqual(content.opening, [
      ':information_source: *CI found something* in octo/example (main): ' +
        `Pins found a problem. ${DETAILS}`,
    ]);
  });

  it('gives its own level to the failure of its job, and to no other job', () => {
    const notice = { ...DRIFT, job: 'drift', level: 'notice' };
    const jobs = { drift: 'failure' };
    const how = (part: Option, exit: string, more = {}) => {
      const { level, content } = post(
        { parts: [part] },
        { jobs: { ...jobs, ...more }, outputs: { exit } },
      );
      return `${level}: ${/CI [^:]*? (?=in|:)/u.exec(content.text)?.[0].trim()}`;
    };
    assert.equal(how(notice, '1'), 'notice: CI found something');
    assert.equal(how(notice, '2'), 'notice: CI did not complete');
    assert.equal(how(notice, '0'), 'notice: CI did not complete');
    assert.equal(how({ ...notice, level: 'alert' }, '1'), 'alert: CI found a problem');
    assert.equal(how({ ...DRIFT, level: 'notice' }, '1'), 'alert: CI failed');
    assert.equal(how(notice, '1', { lint: 'failure' }), 'alert: CI failed');
  });

  it('shows the lines of a report', () => {
    const report = '{"result": "found", "lines": ["v1.2.3"]}';
    const { content } = post(
      { parts: [{ type: 'check', title: 'Tags', report: '{needs.tags.outputs.report}' }] },
      { jobs: { tags: 'success' }, outputs: { report } },
    );
    assert.deepEqual(content.lists, [{ title: '*Tags*', lines: ['• v1.2.3'], max: 10 }]);
  });
});

describe('the words of the configuration', () => {
  it('say what to do about what was found and about what failed', () => {
    const option = {
      parts: [DRIFT],
      'when-found': 'Fix it by *{date.plus-7-days}*.',
      'when-failed': 'Run it again.',
      post: 'always',
    };
    const found = 'Fix it by *2027-01-17*.';
    const cases: readonly (readonly [string, string, readonly string[]])[] = [
      ['1', 'failure', [found]],
      ['2', 'failure', ['Run it again.']],
      ['0', 'cancelled', ['Run it again.']],
      ['1', 'cancelled', [found, 'Run it again.']],
      ['0', 'success', []],
    ];
    for (const [exit, drift, closing] of cases) {
      const { content } = post(option, { jobs: { drift }, outputs: { exit } });
      assert.deepEqual(content.closing, closing);
    }
  });

  it('say what a failed job means without any part', () => {
    const option = { 'when-failed': 'Nothing is deployed.', 'when-found': 'Never shown.' };
    const { content } = post(option, { jobs: { build: 'failure' } });
    assert.deepEqual(content.closing, ['Nothing is deployed.']);
  });

  it('are said once when two options have the same', () => {
    const owner = 'The web team owns this.';
    const { content } = post(
      { parts: [DRIFT], 'when-found': owner, 'when-failed': owner },
      { jobs: { drift: 'cancelled' }, outputs: { exit: '1' } },
    );
    assert.deepEqual(content.closing, [owner]);
  });

  it('ping people only for an alert', () => {
    const option = { mentions: 'U0EXAMPLE1', post: 'always' };
    const failed = post(option, { jobs: { build: 'failure' } });
    assert.ok(failed.content.opening[0]?.endsWith(' <@U0EXAMPLE1>'));
    const passed = post(option, { jobs: { build: 'success' } });
    assert.ok(!passed.content.opening[0]?.includes('<@'));
  });

  it('name the branch', () => {
    const { content } = post(
      { branch: 'release/{needs.build.outputs.line}' },
      { jobs: { build: 'failure' }, outputs: { line: '3.x' } },
    );
    assert.equal(content.header, ':rotating_light: CI failed: octo/example (release/3.x)');
    assert.match(content.text, / in octo\/example \(release\/3\.x\): /u);
    assert.match(JSON.stringify(content.footer), /Branch `release\/3\.x`/u);
  });

  it('cannot be changed by a value', () => {
    const hostile = '<!channel> *x* {env.SECRET}';
    const { content } = post(
      { title: 'Rebuild of {needs.build.outputs.tag}', branch: '{needs.build.outputs.tag}' },
      { jobs: { build: 'failure' }, outputs: { tag: hostile } },
    );
    const inert = '&lt;!channel&gt; ∗x∗ {env.SECRET}';
    const start = `*Rebuild of ${inert} failed* in octo/example (${inert}): `;
    assert.ok(content.opening[0]?.startsWith(start), content.opening[0]);
    assert.ok(!content.text.includes('<!channel>'));
  });
});
