import assert from 'node:assert/strict';
import { test } from 'node:test';

import { InputError, ShapeError } from '#slack-notify/errors';
import { parseContext, plain, readEvent, resultOfJob, resultOfStep } from '#slack-notify/scope';
import { type Given, scopeOf, SHA } from '#slack-notify-test/fakes';

const GIVEN: Given = {
  needs: {
    build: { result: 'success', outputs: { version: '1.2.3', 'image-tag': 'v1' } },
    test_all: { result: 'failure', outputs: {} },
    deploy: { result: 'cancelled' },
    odd: { result: 'gone' },
  },
  steps: {
    upload: { outcome: 'failure', conclusion: 'success', outputs: { digest: 'sha256:ab' } },
    wait: { outcome: 'skipped', outputs: {} },
  },
  event: { release: { tag_name: 'v1.2.3', prerelease: false, id: 7, body: null, assets: [] } },
  env: { WHO: 'octocat', EMPTY: '' },
};

function fill(template: string, given: Given = GIVEN): string {
  return plain(scopeOf(given), template);
}

test('a placeholder is the value that it names', () => {
  const cases: readonly (readonly [string, string])[] = [
    ['{needs.build.result}', 'success'],
    ['{needs.test_all.ended}', 'failed'],
    ['{needs.deploy.ended}', 'was cancelled'],
    ['{needs.build.outputs.version}', '1.2.3'],
    ['{needs.build.outputs.image-tag}', 'v1'],
    ['{steps.upload.outcome}', 'failure'],
    ['{steps.wait.ended}', 'did not run'],
    ['{steps.upload.outputs.digest}', 'sha256:ab'],
    ['{github.repository}', 'octo/example'],
    ['{github.ref_name}', 'main'],
    ['{github.event.release.tag_name}', 'v1.2.3'],
    ['{github.event.release.prerelease}', 'false'],
    ['{github.event.release.id}', '7'],
    ['{env.WHO}', 'octocat'],
    ['{run.url}', 'https://github.com/octo/example/actions/runs/42'],
    ['{run.commit}', '0123456'],
    ['{run.commit-url}', `https://github.com/octo/example/commit/${SHA}`],
    ['{run.repository-url}', 'https://github.com/octo/example'],
    ['{date.today}', '2027-01-10'],
    ['{date.plus-30-days}', '2027-02-09'],
  ];
  for (const [template, value] of cases) {
    assert.equal(fill(template), value, template);
  }
  assert.equal(fill('{env.WHO} made {run.commit}.'), 'octocat made 0123456.');
});

test('what GitHub leaves out is blank, or did not run', () => {
  assert.equal(fill('{needs.build.outputs.other}'), '');
  assert.equal(fill('{needs.deploy.outputs.other}'), '');
  assert.equal(fill('{steps.other.outcome}'), 'skipped');
  assert.equal(fill('{steps.other.outputs.digest}'), '');
  assert.equal(fill('{github.event.release.body}'), '');
  assert.equal(fill('{github.event.inputs.reason}'), '');
  assert.equal(fill('{env.EMPTY}{env.OTHER}{env.constructor}{env.toString}'), '');
});

test('a name that no message can use is an error', () => {
  for (const template of [
    '{needs.build}',
    '{needs.build.outcome}',
    '{needs.build.outputs.a.b}',
    '{steps.upload}',
    '{steps.upload.result}',
    '{steps.upload.conclusion.a}',
    '{github.other}',
    '{github.event_name.a}',
    '{run.id}',
    '{run.constructor}',
    '{date.tomorrow}',
    '{date.today.a}',
    '{env.A.B}',
    '{secrets.HOOK}',
  ]) {
    assert.throws(
      () => fill(template),
      new InputError(`${template} names nothing that a message can use.`),
      template,
    );
  }
});

test('braces that name nothing stay as they are', () => {
  const template = '{} {a} { needs.a.b } $WHO {"a": 1}';
  assert.equal(fill(template), template);
});

test('the webhook, the tokens and the secrets of a step are out of reach', () => {
  const env = {
    'INPUT_WEBHOOK-URL': 'planted',
    ACTIONS_RUNTIME_TOKEN: 'planted',
    ACTIONS_ID_TOKEN_REQUEST_URL: 'planted',
    GITHUB_TOKEN: 'planted',
    GH_TOKEN: 'planted',
    npm_token: 'planted',
    DEPLOY_SECRET_ACCESS_KEY: 'planted',
    DB_PASSWORD: 'planted',
    CLIENT_SECRET: 'planted',
    SLACK_WEBHOOK_URL: 'planted',
  };
  for (const template of [
    ...Object.keys(env).map((name) => `{env.${name}}`),
    '{github.token}',
    '{github.TOKEN}',
  ]) {
    assert.throws(() => fill(template, { env }), InputError, template);
  }
});

test('a value is not read again for placeholders', () => {
  assert.equal(fill('{env.WHO}', { env: { WHO: '{env.OTHER} $& $1' } }), '{env.OTHER} $& $1');
});

test('an object or a list is no value', () => {
  assert.throws(() => fill('{github.event.release}'), ShapeError);
  assert.throws(() => fill('{github.event.release.assets}'), ShapeError);
});

test('a job that the needs input does not have is an error, and a step did not run', () => {
  const { needs, steps } = scopeOf(GIVEN);
  assert.equal(resultOfJob(needs, 'build'), 'success');
  assert.throws(
    () => resultOfJob(needs, 'publish'),
    new InputError('needs has no job "publish". Is it in the needs of the job that posts?'),
  );
  assert.throws(() => fill('{needs.publish.outputs.a}'), InputError);
  assert.throws(() => resultOfJob(needs, 'odd'), ShapeError);
  assert.equal(resultOfStep(steps, 'upload'), 'failure');
  assert.equal(resultOfStep(steps, 'other'), 'skipped');
});

test('the needs and the steps inputs are JSON objects', () => {
  assert.deepEqual(parseContext('needs', '{"a": {"result": "success"}}').value, {
    a: { result: 'success' },
  });
  assert.deepEqual(parseContext('needs', ' ').value, {});
  assert.throws(() => parseContext('needs', '[]'), new ShapeError('needs is not an object'));
  assert.throws(() => parseContext('steps', '{'), new ShapeError('steps is not JSON'));
});

test('a run without an event file has an empty event', () => {
  assert.deepEqual(readEvent({}).value, {});
});
