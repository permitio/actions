import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { messageContext } from '#slack-notify-test/fakes';
import type { PartResult } from '#slack-notify/part';
import { fieldGroups, readParts } from '#slack-notify/part-fields';
import { isComplete } from '#slack-notify/scan/gaps';
import { job } from '#slack-notify/parts/job';
import { Shape } from '#slack-notify/shape';

const NEEDS = {
  lint: { result: 'success', outputs: {} },
  build: { result: 'failure', outputs: { upload: 'failure', sign: 'success', bad: 'neutral' } },
  scan: { result: 'cancelled', outputs: {} },
  deploy: { result: 'skipped', outputs: {} },
};
const STEPS = { upload: { outcome: 'failure' }, sign: { outcome: 'success' } };

function read(option: Readonly<Record<string, unknown>>) {
  const config = new Shape([{ type: 'job', title: 'Hardening', ...option }], 'config.parts');
  return readParts(config, { job }, messageContext({ needs: NEEDS, steps: STEPS }));
}

function evaluate(option: Readonly<Record<string, unknown>>): PartResult {
  const [part] = read(option);
  assert.ok(part);
  return part.result;
}

describe('job', () => {
  it('says how a job, a step or the result of a step ended', () => {
    const cases: readonly (readonly [object, string, string])[] = [
      [{ job: 'build' }, ':x: The build job failed.', 'Hardening failed'],
      [{ job: 'scan' }, ':x: The scan job was cancelled.', 'Hardening ended cancelled'],
      [{ job: 'deploy' }, ':x: The deploy job did not run.', 'Hardening did not run'],
      [{ step: 'upload' }, ':x: The upload step failed.', 'Hardening failed'],
      [{ step: 'never' }, ':x: The never step did not run.', 'Hardening did not run'],
      [{ result: '{needs.build.outputs.upload}' }, ':x: Failed.', 'Hardening failed'],
      [
        { job: ['lint', 'deploy', 'scan'], step: 'upload' },
        ':x: The deploy job did not run. The scan job was cancelled. The upload step failed.',
        'Hardening failed',
      ],
      [
        { job: 'deploy', result: 'cancelled' },
        ':x: Was cancelled. The deploy job did not run.',
        'Hardening ended cancelled',
      ],
    ];
    for (const [option, line, text] of cases) {
      const { lines, phrases, produced } = evaluate({ ...option });
      assert.deepEqual(lines, [line]);
      const ranToEnd = text === 'Hardening failed' && !line.includes('cancelled');
      assert.deepEqual(phrases, [{ level: 'alert', text, failed: true, ranToEnd }]);
      assert.equal(produced, null);
    }
  });

  it('reads an output that has no result as a step that did not run', () => {
    for (const output of ['missing', 'bad']) {
      const { lines } = evaluate({ result: `{needs.build.outputs.${output}}` });
      assert.deepEqual(lines, [':x: Did not run.']);
    }
  });

  it('has no phrase when everything passed', () => {
    for (const option of [
      { job: 'lint' },
      { step: 'sign' },
      { job: ['lint'], step: ['sign'], result: '{needs.build.outputs.sign}' },
    ]) {
      const { lines, phrases } = evaluate(option);
      assert.deepEqual(lines, [':white_check_mark: Passed.']);
      assert.deepEqual(phrases, []);
    }
    const { lines } = evaluate({ job: 'lint', passed: 'Signed by `{needs.lint.result}`.' });
    assert.deepEqual(lines, [':white_check_mark: Signed by `success`.']);
  });

  it('says what a failure means, and only then', () => {
    const option = { 'when-failed': 'Nothing was signed.', 'when-found': 'Never shown.' };
    const failed = read({ ...option, job: 'build' });
    assert.deepEqual(fieldGroups(failed)[0]?.fields[0]?.lines, [
      ':x: The build job failed.',
      'Nothing was signed.',
    ]);
    assert.equal(isComplete(failed), false);
    const passed = read({ ...option, job: 'lint' });
    assert.deepEqual(fieldGroups(passed)[0]?.fields[0]?.lines, [':white_check_mark: Passed.']);
    assert.equal(isComplete(passed), true);
  });

  it('refuses options that name nothing', () => {
    const refused: readonly (readonly [object, RegExp])[] = [
      [{}, /^config\.parts\[0\] has none of job, step and result$/u],
      [{ job: 'other' }, /^needs has no job "other"\./u],
      [{ job: '' }, /^config\.parts\[0\]\.job is empty$/u],
      [{ job: 'lint', counts: [] }, /^config\.parts\[0\] has unknown keys: counts$/u],
    ];
    for (const [option, message] of refused) {
      assert.throws(() => evaluate({ ...option }), { message });
    }
  });
});
