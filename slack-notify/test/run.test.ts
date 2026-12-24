import assert from 'node:assert/strict';
import { test } from 'node:test';

import { InputError } from '#slack-notify/errors';
import { ended, footer, parseHttps, runContext } from '#slack-notify/run';
import { RUN_ENV, SHA } from '#slack-notify-test/fakes';

test('the run comes from the variables of the runner', () => {
  assert.deepEqual(runContext({ ...RUN_ENV, GITHUB_SERVER_URL: 'https://github.example//' }), {
    repo: 'octo/example',
    ref: 'main',
    refType: 'branch',
    sha: SHA,
    serverUrl: 'https://github.example',
    repoUrl: 'https://github.example/octo/example',
    runUrl: 'https://github.example/octo/example/actions/runs/42',
    commitUrl: `https://github.example/octo/example/commit/${SHA}`,
  });
});

test('a variable that is missing or odd is an error that does not repeat it', () => {
  const cases: readonly (readonly [string, string | undefined, string])[] = [
    ['GITHUB_SERVER_URL', undefined, 'GITHUB_SERVER_URL is not set.'],
    ['GITHUB_SERVER_URL', 'http://github.com', 'GITHUB_SERVER_URL is not an https URL.'],
    ['GITHUB_REPOSITORY', '', 'GITHUB_REPOSITORY is not set.'],
    ['GITHUB_REPOSITORY', 'octo', 'GITHUB_REPOSITORY is not in the expected form.'],
    ['GITHUB_REPOSITORY', 'octo/a|b', 'GITHUB_REPOSITORY is not in the expected form.'],
    ['GITHUB_RUN_ID', '42/../1', 'GITHUB_RUN_ID is not in the expected form.'],
    ['GITHUB_SHA', SHA.slice(0, 7), 'GITHUB_SHA is not in the expected form.'],
    ['GITHUB_SHA', `${SHA}\n`, 'GITHUB_SHA is not in the expected form.'],
    ['GITHUB_REF_NAME', undefined, 'GITHUB_REF_NAME is not set.'],
  ];
  for (const [name, value, message] of cases) {
    assert.throws(() => runContext({ ...RUN_ENV, [name]: value }), new InputError(message));
  }
});

test('the footer names the branch or the tag, the commit and the run', () => {
  const run = runContext({ ...RUN_ENV, GITHUB_REF_NAME: 'a`b<!here>' });
  const links =
    ` · Commit <https://github.com/octo/example/commit/${SHA}|0123456>` +
    ' · <https://github.com/octo/example/actions/runs/42|View the run>';
  assert.deepEqual(footer(run), {
    type: 'context',
    elements: [{ type: 'mrkdwn', text: `Branch \`a’b&lt;!here&gt;\`${links}`, verbatim: true }],
  });
  const tag = runContext({ ...RUN_ENV, GITHUB_REF_NAME: 'v1.2.3', GITHUB_REF_TYPE: 'tag' });
  assert.deepEqual(footer(tag), {
    type: 'context',
    elements: [{ type: 'mrkdwn', text: `Tag \`v1.2.3\`${links}`, verbatim: true }],
  });
});

test('each result has words that follow the name of a job', () => {
  assert.deepEqual(
    [ended('success'), ended('failure'), ended('cancelled'), ended('skipped')],
    ['passed', 'failed', 'was cancelled', 'did not run'],
  );
});

test('only an https URL is one', () => {
  assert.equal(parseHttps('https://example.com/a')?.href, 'https://example.com/a');
  for (const raw of ['', 'example.com', 'http://example.com', 'file:///a', 'https://']) {
    assert.equal(parseHttps(raw), null, raw);
  }
});
