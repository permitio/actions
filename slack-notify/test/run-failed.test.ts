import assert from 'node:assert/strict';
import { test } from 'node:test';

import { validatePayload } from '#slack-notify/blocks';
import { InputError } from '#slack-notify/errors';
import { compose } from '#slack-notify/message';
import type { Env } from '#slack-notify/run';
import { runFailed } from '#slack-notify/run-failed';
import { RUN_ENV, SHA, shownText } from '#slack-notify-test/fakes';

function shown(env: Env, why = 'config is not JSON'): string {
  const { content } = runFailed({ ...RUN_ENV, ...env }, why);
  return shownText(validatePayload(compose(content)));
}

test('the notice says which workflow has no result, why, and how its jobs ended', () => {
  const needs = {
    audit: { result: 'failure' },
    build_all: { result: 'cancelled' },
    test: { result: 'success' },
    publish: { result: 'skipped' },
  };
  assert.equal(
    shown({ INPUT_NEEDS: JSON.stringify(needs) }),
    [
      ':rotating_light: octo/example: Nightly could not report its result',
      'There is no result, which is not a clean one. The reason: config is not JSON',
      '*Jobs*: audit failed, build_all was cancelled, test passed, publish did not run.',
      `Branch \`main\` · Commit <https://github.com/octo/example/commit/${SHA}|0123456>` +
        ' · <https://github.com/octo/example/actions/runs/42|View the run>',
    ].join('\n'),
  );
});

test('it is an alert, and it is not complete', () => {
  const { level, complete, content } = runFailed(RUN_ENV, 'a');
  assert.deepEqual([level, complete], ['alert', false]);
  assert.equal(content.text, ':rotating_light: octo/example: Nightly could not report its result.');
});

test('it does not depend on inputs that can be read', () => {
  for (const needs of ['', '{}', '{', '[]', '{"a": {}}', '{"a": {"result": "gone"}}']) {
    assert.doesNotMatch(shown({ INPUT_NEEDS: needs }), /Jobs/u, needs);
  }
  assert.match(shown({ GITHUB_WORKFLOW: undefined }), /octo\/example: a workflow could not/u);
});

test('hostile and long texts are shown as they are spelled, and cut', () => {
  const needs = Object.fromEntries(
    Array.from({ length: 30 }, (_value, index) => [`job${index} <!here>`, { result: 'failure' }]),
  );
  const text = shown(
    { GITHUB_WORKFLOW: 'A <!channel>\n@here', INPUT_NEEDS: JSON.stringify(needs) },
    `<!channel> ${'a'.repeat(1000)}`,
  );
  assert.match(text, /job19 &lt;!here&gt; failed\./u);
  assert.doesNotMatch(text, /job20/u);
  assert.ok(text.includes('The reason: &lt;!channel&gt; aaa'));
  assert.ok(!text.includes('a'.repeat(500)));
});

test('without a run there is nothing to link to', () => {
  assert.throws(
    () => runFailed({ ...RUN_ENV, GITHUB_RUN_ID: '' }, 'a'),
    new InputError('GITHUB_RUN_ID is not set.'),
  );
});
