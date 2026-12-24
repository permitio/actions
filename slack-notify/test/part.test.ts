import assert from 'node:assert/strict';
import { test } from 'node:test';

import { InputError, ShapeError } from '#slack-notify/errors';
import { joinPhrases, levelOf, type Phrase, stopped } from '#slack-notify/part';
import { Shape } from '#slack-notify/shape';
import { scopeOf } from '#slack-notify-test/fakes';

const scope = scopeOf({
  needs: {
    audit: { result: 'failure' },
    build_all: { result: 'cancelled' },
    test: { result: 'success' },
  },
  steps: { scan: { outcome: 'failure', conclusion: 'success' }, upload: { outcome: 'success' } },
});

function stops(part: unknown): readonly string[] {
  return stopped(new Shape(part, 'parts[0]'), scope).map(({ text }) => text);
}

test('the worst phrase gives the level', () => {
  const alert: Phrase = { level: 'alert', text: 'a' };
  const notice: Phrase = { level: 'notice', text: 'b' };
  assert.equal(levelOf([]), 'ok');
  assert.equal(levelOf([notice]), 'notice');
  assert.equal(levelOf([notice, alert]), 'alert');
});

test('phrases have the alerts first and say the same thing once', () => {
  const phrases: readonly Phrase[] = [
    { level: 'notice', text: '3 warnings' },
    { level: 'alert', text: 'the scan job failed', failed: true },
    { level: 'alert', text: '1 leak' },
    { level: 'alert', text: 'the scan job failed', failed: true },
  ];
  assert.equal(joinPhrases(phrases), 'the scan job failed; 1 leak; 3 warnings');
});

test('a part names the jobs and the steps that did not pass', () => {
  assert.deepEqual(stops({}), []);
  assert.deepEqual(stops({ job: 'test', step: 'upload' }), []);
  assert.deepEqual(stops({ job: 'audit' }), ['The audit job failed']);
  assert.deepEqual(stops({ job: ['test', 'build_all', 'audit'], step: ['scan', 'other'] }), [
    'The build_all job was cancelled',
    'The audit job failed',
    'The scan step failed',
    'The other step did not run',
  ]);
  assert.deepEqual(
    stopped(new Shape({ job: 'build_all' }, 'parts[0]'), scope).map(({ result }) => result),
    ['cancelled'],
  );
});

test('a job that the needs input does not have is an error', () => {
  assert.throws(() => stops({ job: 'publish' }), InputError);
  assert.throws(() => stops({ job: ' ' }), new ShapeError('parts[0].job is empty'));
  assert.throws(() => stops({ job: [1] }), new ShapeError('parts[0].job[0] is not text'));
});
