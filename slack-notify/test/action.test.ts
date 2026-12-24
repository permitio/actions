import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import { context, type SlackPayload, validatePayload } from '#slack-notify/blocks';
import type { BuildMessage } from '#slack-notify/message';
import { MESSAGES } from '#slack-notify/messages';
import {
  answer,
  failing,
  type Outcome,
  runAction,
  type Setup,
  SHA,
  shownText,
  WEBHOOK,
} from '#slack-notify-test/fakes';

const NO_WEBHOOK = { 'webhook-url': '' };
const NOT_POSTED = 'The webhook-url input is empty, so the notice was not posted.';
const NOT_BUILT = { config: '{"text": ""}' };

/** Runs the action and checks what holds for every run: nothing that it writes has the webhook. */
async function act(testContext: TestContext, setup: Setup = {}): Promise<Outcome> {
  const outcome = await runAction(testContext, setup);
  const { lines, outputs, summary, posts } = outcome;
  assert.doesNotMatch(JSON.stringify([lines, outputs, summary, posts]), /planted/u);
  for (const post of posts) {
    assert.deepEqual(validatePayload(post), post);
  }
  return outcome;
}

/** Adds a message for the time of a test, to answer with what no message of the action needs. */
function withMessage(testContext: TestContext, name: string, build: BuildMessage): void {
  const messages = MESSAGES as Record<string, BuildMessage>;
  messages[name] = build;
  testContext.after(() => Reflect.deleteProperty(messages, name));
}

test('a message is posted', async (testContext) => {
  const { code, lines, requests, posts, outputs, summary } = await act(testContext);
  assert.equal(code, 0);
  assert.deepEqual(lines, ['Posted the notice to Slack.']);
  assert.deepEqual(
    requests.map(({ url }) => url),
    [WEBHOOK],
  );
  assert.equal(posts[0]?.text, ':information_source: The nightly build failed.');
  assert.deepEqual(outputs, { outcome: 'posted', level: 'notice', complete: 'true' });
  assert.equal(summary, '');
});

test('the webhook is the first line of the secret', async (testContext) => {
  for (const secret of [`  ${WEBHOOK} \n`, `\r\n${WEBHOOK}\r\nplanted note\n`]) {
    const { code, requests } = await act(testContext, { inputs: { 'webhook-url': secret } });
    assert.equal(code, 0);
    assert.equal(requests[0]?.url, WEBHOOK);
  }
});

test('a webhook that is not of Slack gets nothing', async (testContext) => {
  for (const secret of ['planted', 'https://planted.example/services/T000/B000/a', 'a\nplanted']) {
    const { code, lines, requests, outputs } = await act(testContext, {
      inputs: { 'webhook-url': secret },
      env: { GITHUB_EVENT_NAME: 'pull_request' },
    });
    assert.equal(code, 1);
    assert.deepEqual(lines, [
      '::error title=Slack post failed::' +
        'The webhook-url input is not an https://hooks.slack.com/services/ URL.',
    ]);
    assert.equal(requests.length, 0);
    assert.equal(outputs['outcome'], 'failed');
  }
});

test('a missing webhook fails the step', async (testContext) => {
  const events = ['schedule', 'workflow_dispatch', 'release', 'pull_request_target', undefined];
  for (const name of events) {
    const { code, lines, outputs } = await act(testContext, {
      inputs: NO_WEBHOOK,
      env: { GITHUB_EVENT_NAME: name },
      event: { repository: { fork: false } },
    });
    assert.equal(code, 1);
    assert.deepEqual(lines, [`::error title=Slack not configured::${NOT_POSTED}`]);
    assert.deepEqual(outputs, { outcome: 'not-configured', level: 'notice', complete: 'true' });
  }
});

test('a fork and a pull request have no webhook, and the step passes', async (testContext) => {
  const fork = { repository: { fork: true } };
  const cases: readonly Setup[] = [
    { env: { GITHUB_EVENT_NAME: 'schedule' }, event: fork },
    { env: { GITHUB_EVENT_NAME: 'pull_request' } },
    { env: { GITHUB_EVENT_NAME: 'pull_request_review' } },
  ];
  for (const setup of cases) {
    const { code, lines, outputs } = await act(testContext, { ...setup, inputs: NO_WEBHOOK });
    assert.equal(code, 0);
    assert.deepEqual(lines, [`::notice title=Slack not configured::${NOT_POSTED}`]);
    assert.equal(outputs['outcome'], 'not-configured');
  }
});

test('a workflow can ask only for a warning', async (testContext) => {
  const inputs = { ...NO_WEBHOOK, 'if-no-webhook': 'warn' };
  const { code, lines, outputs } = await act(testContext, { inputs });
  assert.equal(code, 0);
  assert.deepEqual(lines, [`::warning title=Slack not configured::${NOT_POSTED}`]);
  assert.equal(outputs['outcome'], 'not-configured');
  const fork = await act(testContext, { inputs, event: { repository: { fork: true } } });
  assert.match(fork.lines[0] ?? '', /^::notice /u);
});

test('a dry run builds and checks the message, and needs no webhook', async (testContext) => {
  const { code, lines, requests, outputs } = await act(testContext, {
    inputs: { ...NO_WEBHOOK, 'dry-run': 'true' },
  });
  assert.equal(code, 0);
  assert.deepEqual(lines, ['This is a dry run, so the notice was not posted.']);
  assert.equal(requests.length, 0);
  assert.equal(outputs['outcome'], 'dry-run');
  const payload: unknown = JSON.parse(outputs['payload'] ?? '');
  assert.deepEqual(validatePayload(payload), payload);
});

test('a dry run does not write where the secrets are to an output', async (testContext) => {
  const inputs = { message: 'verified-secrets', config: '{"file": "a.txt", "new-file": "b.txt"}' };
  const files = {
    'a.txt': 'Demo: src/app.ts, line 7',
    'b.txt': 'demo-key: src/app.ts\nsrc/app.ts',
  };
  const posted = await act(testContext, { inputs, files });
  assert.equal(shownText(posted.posts[0] ?? assert.fail('no post')).split('src/app.ts').length, 4);
  const dry = await act(testContext, { inputs: { ...inputs, 'dry-run': 'true' }, files });
  assert.deepEqual([dry.code, dry.posts], [0, []]);
  assert.doesNotMatch(JSON.stringify([dry.outputs, dry.lines, dry.summary]), /src|app|line 7/u);
  const payload = JSON.parse(dry.outputs['payload'] ?? '') as SlackPayload;
  assert.match(shownText(payload), /gitleaks has 2 new findings/u);
  assert.equal(shownText(payload).split('which a dry run does not show').length, 4);
});

test('a message with nothing to report posts nothing and needs no webhook', async (testContext) => {
  withMessage(testContext, 'quiet', () => ({ kind: 'nothing', why: 'All 3 checks passed.' }));
  const { code, lines, requests, outputs } = await act(testContext, {
    inputs: { ...NO_WEBHOOK, message: 'quiet' },
  });
  assert.equal(code, 0);
  assert.deepEqual(lines, ['All 3 checks passed.']);
  assert.equal(requests.length, 0);
  assert.deepEqual(outputs, { outcome: 'nothing', level: 'ok', complete: 'true' });
});

test('the counts of a message go to the summary of the job only when asked', async (testContext) => {
  withMessage(testContext, 'counted', () => ({
    kind: 'post',
    what: 'the count',
    level: 'ok',
    complete: false,
    content: { header: null, text: 'a', opening: ['a'], footer: context('a') },
    summary: '| 3 findings |',
  }));
  const inputs = { message: 'counted' };
  const without = await act(testContext, { inputs });
  assert.equal(without.summary, '');
  assert.equal(without.outputs['complete'], 'false');
  const asked = await act(testContext, { inputs: { ...inputs, 'job-summary': 'true' } });
  assert.equal(asked.summary, '| 3 findings |\n');
  const nothing = await act(testContext, { inputs: { 'job-summary': 'true' } });
  assert.equal(nothing.summary, '');
  const unposted = await act(testContext, {
    inputs: { ...inputs, ...NO_WEBHOOK, 'job-summary': 'true' },
  });
  const why = 'The webhook-url input is empty, so the count was not posted.';
  assert.equal(unposted.summary, `| 3 findings |\n\n${why}\n`);
});

test('a value cannot format the summary of the job without a webhook', async (testContext) => {
  const inputs = {
    ...NO_WEBHOOK,
    message: 'verified-secrets',
    config: JSON.stringify({
      file: 'a.txt',
      'when-not-posted':
        'Run `scan.sh {needs.scan.outputs.where}` or ask {needs.scan.outputs.who}.',
    }),
    needs: JSON.stringify({
      scan: {
        result: 'failure',
        outputs: { where: 'a`b', who: '<img src=x>\n# @octo [here](https://evil.example)' },
      },
    }),
    'job-summary': 'true',
  };
  const { code, lines, summary } = await act(testContext, {
    inputs,
    files: { 'a.txt': 'Demo: src/app.ts, line 7' },
  });
  assert.equal(code, 1);
  assert.match(lines[0] ?? '', /Run `scan\.sh a`b` or ask <img src=x> # @octo \[here\]/u);
  assert.match(summary, /was not posted\. Run `scan\.sh a\u2019b` or ask \\<img src=x\\> \\# /u);
  assert.match(summary, / \\# \\@octo \\\[here\\\]\(https\\:\\\/\\\/evil/u);
  assert.doesNotMatch(summary, /app\.ts/u);
});

test('each thing without a full result is a warning of the run', async (testContext) => {
  withMessage(testContext, 'partly', () => ({
    kind: 'post',
    what: 'the counts',
    level: 'alert',
    complete: false,
    gaps: ['npm: no npm report', '100% of pip: the pip job failed'],
    content: { header: null, text: 'a', opening: ['a'], footer: context('a') },
  }));
  const { code, lines } = await act(testContext, { inputs: { message: 'partly' } });
  assert.equal(code, 0);
  assert.deepEqual(lines, [
    '::warning title=No full result::npm: no npm report.',
    '::warning title=No full result::100%25 of pip: the pip job failed.',
    'Posted the counts to Slack.',
  ]);
});

test('nothing to post without a full result is a warning, not a clean run', async (testContext) => {
  withMessage(testContext, 'unknown', () => ({
    kind: 'nothing',
    why: 'Nothing is posted.',
    gaps: ['The scan gave no count'],
  }));
  const { code, lines, outputs, posts } = await act(testContext, {
    inputs: { message: 'unknown' },
  });
  assert.equal(code, 0);
  assert.equal(posts.length, 0);
  assert.deepEqual(outputs, { outcome: 'nothing', level: 'notice', complete: 'false' });
  assert.deepEqual(lines, [
    '::warning title=No full result::The scan gave no count.',
    'Nothing is posted.',
  ]);
});

test('a message that cannot be built is an error, and the channel hears of it', async (testContext) => {
  const { code, lines, posts, outputs } = await act(testContext, {
    inputs: { ...NOT_BUILT, needs: '{"audit": {"result": "failure"}}' },
  });
  assert.equal(code, 1);
  assert.deepEqual(lines, [
    '::error title=Slack message not built::config.text is empty once its values are filled in',
    'Posted the notice that this run could not report its result to Slack.',
  ]);
  assert.equal(posts.length, 1);
  const [post = assert.fail('no post')] = posts;
  assert.ok(shownText(post).includes('The reason: config.text is empty once its values'));
  assert.ok(shownText(post).includes('*Jobs*: audit failed.'));
  assert.deepEqual(outputs, { outcome: 'failed', level: 'alert', complete: 'false' });
});

test('an input that cannot be used says so', async (testContext) => {
  const cases: readonly (readonly [Setup['inputs'], string])[] = [
    [{ message: 'planned' }, 'The message input is not one of '],
    [{ message: 'constructor' }, 'The message input is not one of '],
    [{ config: '' }, 'Set one of the config and the config-file inputs.'],
    [{ 'config-file': 'a.json' }, 'Set one of the config and the config-file inputs.'],
    [{ config: '{' }, 'config is not JSON'],
    [{ config: '[]' }, 'config is not an object'],
    [{ config: '{"text": "a", "colour": "red"}' }, 'config has unknown keys: colour'],
    [{ config: '', 'config-file': 'a.json' }, 'The file of the config-file input is missing.'],
    [
      { config: '', 'config-file': '.' },
      'The file of the config-file input is unreadable: it is not a file.',
    ],
    [{ needs: '{' }, 'needs is not JSON'],
    [{ steps: '[]' }, 'steps is not an object'],
    [{ 'job-summary': 'yes' }, 'The job-summary input is not one of false, true.'],
    [{ 'if-no-webhook': 'ignore' }, 'The if-no-webhook input is not one of error, warn.'],
  ];
  for (const [inputs = {}, problem] of cases) {
    const { code, lines, posts, outputs } = await act(testContext, { inputs });
    assert.equal(code, 1, problem);
    assert.ok(lines[0]?.startsWith(`::error title=Slack message not built::${problem}`), lines[0]);
    assert.equal(posts.length, 1, problem);
    assert.equal(outputs['outcome'], 'failed');
  }
});

test('a dry run that is spelled wrong posts nothing', async (testContext) => {
  const { code, lines, requests } = await act(testContext, { inputs: { 'dry-run': 'yes' } });
  assert.equal(code, 1);
  assert.deepEqual(lines, [
    '::error title=Slack message not built::The dry-run input is not one of false, true.',
    'This is a dry run, so the notice that this run could not report its result was not posted.',
  ]);
  assert.equal(requests.length, 0);
});

test('a dry run posts nothing, also when the message cannot be built', async (testContext) => {
  const { code, requests } = await act(testContext, {
    inputs: { ...NOT_BUILT, 'dry-run': 'true' },
  });
  assert.equal(code, 1);
  assert.equal(requests.length, 0);
});

test('a message that cannot be built fails also without a webhook', async (testContext) => {
  const inputs = { ...NOT_BUILT, ...NO_WEBHOOK, 'if-no-webhook': 'warn' };
  const { code, lines, outputs } = await act(testContext, { inputs });
  assert.equal(code, 1);
  assert.match(lines[0] ?? '', /^::error title=Slack message not built::/u);
  assert.match(lines[1] ?? '', /^::error title=Slack not configured::/u);
  assert.equal(outputs['outcome'], 'failed');
});

test('the message can come from a file of the workspace', async (testContext) => {
  const { code, posts } = await act(testContext, {
    inputs: { config: '', 'config-file': 'out/../report.json' },
    files: { 'report.json': '{"title": "A report", "text": "Two `tests` are slow."}' },
  });
  assert.equal(code, 0);
  assert.match(shownText(posts[0] ?? assert.fail('no post')), /A report\nTwo `tests` are slow\./u);
});

test('a refused webhook fails the step, and nothing more goes to it', async (testContext) => {
  const { code, lines, requests, outputs } = await act(testContext, {
    answers: [answer(404, 'no_service')],
  });
  assert.equal(code, 1);
  assert.deepEqual(lines, [
    '::error title=Slack post failed::Slack answered 404 (no_service). ' +
      'Check the secret that the webhook-url input gets.',
  ]);
  assert.equal(requests.length, 1);
  assert.equal(outputs['outcome'], 'failed');
});

test('a message that Slack refuses is replaced by one that says so', async (testContext) => {
  const { code, lines, posts, outputs } = await act(testContext, {
    answers: [answer(400, 'invalid_blocks'), answer(200, 'ok')],
  });
  assert.equal(code, 1);
  assert.deepEqual(lines, [
    '::error title=Slack post failed::Slack answered 400 (invalid_blocks). ' +
      'Slack refused the message itself, not the webhook.',
    'Posted the notice that this run could not report its result to Slack.',
  ]);
  assert.equal(posts.length, 2);
  assert.ok(shownText(posts[1] ?? assert.fail('no post')).includes('Slack answered 400'));
  assert.deepEqual(outputs, { outcome: 'failed', level: 'alert', complete: 'false' });
});

test('a long message that Slack refuses is posted with less of its lists', async (testContext) => {
  // Of 7 items only the last one does not fit, and the note about it takes its place.
  for (const length of [7, 20]) {
    const items = Array.from({ length }, (_, index) => `${index} ${'a'.repeat(1500)}`);
    const config = JSON.stringify({ level: 'alert', text: 'a', lists: [{ title: 'l', items }] });
    const { code, lines, posts, outputs } = await act(testContext, {
      inputs: { config },
      answers: [answer(400, 'msg_blocks_too_long'), answer(200, 'ok')],
    });
    assert.equal(code, 0, `${length} items`);
    assert.deepEqual(lines, [
      '::warning title=Slack message shortened::Slack answered 400 (msg_blocks_too_long). ' +
        'Slack refused the message itself, not the webhook. A shorter one was posted.',
      'Posted the notice to Slack.',
    ]);
    const [long = assert.fail('no post'), short = assert.fail('no second post')] = posts;
    assert.ok(JSON.stringify(long.blocks).length > 10_000);
    assert.ok(JSON.stringify(short.blocks).length <= 10_000);
    assert.match(shownText(short), /The rest is left out/u);
    assert.deepEqual(outputs, { outcome: 'posted', level: 'alert', complete: 'true' });
  }
});

test('when Slack is away the step fails with both errors', async (testContext) => {
  const { code, lines, requests, waits } = await act(testContext, {
    answers: [failing(new TypeError('planted', { cause: { code: 'ENOTFOUND' } }))],
  });
  const reason = 'the request to Slack failed: TypeError (ENOTFOUND), after 3 attempts.';
  assert.equal(code, 1);
  assert.deepEqual(lines, [
    `::error title=Slack post failed::${reason}`,
    `::error title=Slack post failed::The notice about this failure was not posted either: ${reason}`,
  ]);
  assert.equal(requests.length, 6);
  assert.deepEqual(waits, [2000, 4000, 2000, 4000]);
});

test('a run without its variables fails and does not throw', async (testContext) => {
  for (const name of ['GITHUB_SHA', 'GITHUB_REPOSITORY']) {
    const env = { [name]: 'planted' };
    const { code, lines, requests, outputs } = await act(testContext, { env });
    assert.equal(code, 1);
    const why = `${name} is not in the expected form.`;
    assert.deepEqual(lines, [
      `::error title=Slack message not built::${why}`,
      '::error title=Slack message not built::' +
        `The notice about this failure was not posted either: ${why}`,
    ]);
    assert.equal(requests.length, 0);
    assert.equal(outputs['outcome'], 'failed');
  }
});

test('an error of another kind shows only its name', async (testContext) => {
  const { code, lines } = await act(testContext, {
    inputs: NO_WEBHOOK,
    env: { GITHUB_EVENT_PATH: '/planted/event' },
  });
  assert.equal(code, 1);
  assert.equal(lines[0], '::error title=Slack message not built::an unexpected Error');
  assert.match(lines[1] ?? '', /^::error title=Slack not configured::/u);
});

test('a message about a tag names the tag', async (testContext) => {
  const { posts } = await act(testContext, {
    env: { GITHUB_REF_NAME: 'v1.2.3', GITHUB_REF_TYPE: 'tag' },
  });
  assert.ok(
    shownText(posts[0] ?? assert.fail('no post')).endsWith(
      `Tag \`v1.2.3\` · Commit <https://github.com/octo/example/commit/${SHA}|0123456>` +
        ' · <https://github.com/octo/example/actions/runs/42|View the run>',
    ),
  );
});
