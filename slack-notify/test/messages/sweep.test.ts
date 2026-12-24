import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { messageContext } from '#slack-notify-test/fakes';
import type { Message, Post } from '#slack-notify/message';
import { sweep } from '#slack-notify/messages/sweep';
import { Shape } from '#slack-notify/shape';

const GUIDE = 'https://github.com/octo/example/blob/main/CONTRIBUTING.md#leftovers';
const CONFIG = {
  job: 'sweep',
  'exit-code': '{needs.sweep.outputs.exit}',
  found: '{needs.sweep.outputs.found}',
  deleted: '{needs.sweep.outputs.deleted}',
  failed: '{needs.sweep.outputs.failed}',
  mode: '{needs.sweep.outputs.mode}',
  'max-age-hours': '6',
  guide: '{run.repository-url}/blob/main/CONTRIBUTING.md#leftovers',
};
const CLEAN = { exit: '0', found: '0', deleted: '0', failed: '0', mode: 'delete' };
const COULD_NOT = { exit: '1', found: '5', deleted: '3', failed: '2', mode: 'delete' };

interface Given {
  readonly outputs?: Readonly<Record<string, string>>;
  readonly ended?: string;
  readonly event?: string;
  readonly option?: Readonly<Record<string, unknown>>;
}

function build(given: Given): Message {
  const { outputs = {}, ended = 'success', event = 'schedule', option = {} } = given;
  const needs = { sweep: { result: ended, outputs } };
  const context = messageContext({ needs, env: { GITHUB_EVENT_NAME: event } });
  return sweep(new Shape({ ...CONFIG, ...option }, 'config'), context);
}

function post(given: Given): Post {
  const message = build(given);
  assert.equal(message.kind, 'post');
  return message;
}

describe('sweep', () => {
  it('posts that it found nothing only when a person started it', () => {
    assert.deepEqual(build({ outputs: CLEAN }), {
      kind: 'nothing',
      why: 'The sweep found no leftover, so there is nothing to post.',
    });
    const message = post({ outputs: CLEAN, event: 'workflow_dispatch' });
    const { content, level, complete, what } = message;
    assert.equal(level, 'ok');
    assert.equal(complete, true);
    assert.equal(what, 'the result of the sweep');
    assert.equal(content.header, null);
    assert.deepEqual(content.opening, [
      ':white_check_mark: *No leftover scratch environment in octo/example*: ' +
        'none older than 6 hours.',
    ]);
    assert.deepEqual(content.closing, [`<${GUIDE}|How the sweep works>`]);
  });

  it('gives the age limit as it is', () => {
    const event = 'workflow_dispatch';
    const cases: readonly (readonly [string, string])[] = [
      ['1', '1 hour'],
      ['1.5', '1.5 hours'],
    ];
    for (const [age, words] of cases) {
      const { content } = post({ outputs: CLEAN, event, option: { 'max-age-hours': age } });
      assert.ok(content.text.endsWith(`none older than ${words}.`), content.text);
    }
  });

  it('gives a notice for what it only listed', () => {
    for (const mode of ['list', 'dry-run']) {
      const { content, level, complete, what } = post({
        outputs: { ...CLEAN, found: '2', mode },
        option: { 'how-to-delete': 'Set `SWEEP` to `delete`.', mentions: 'U0EXAMPLE1' },
      });
      assert.equal(level, 'notice');
      assert.equal(complete, true);
      assert.equal(what, 'the notice of the sweep');
      assert.equal(content.header, null);
      assert.deepEqual(content.opening, [
        ':information_source: *2 leftover scratch environments found in octo/example, none ' +
          'deleted.* This run only lists them, in its job summary. Set `SWEEP` to `delete`.',
      ]);
      assert.deepEqual(content.closing, [`<${GUIDE}|What to do>`]);
    }
    const { content } = post({ outputs: { ...CLEAN, found: '1', mode: 'list' } });
    assert.match(content.text, /1 leftover scratch environment found .* Start the workflow in/u);
  });

  it('says what it deleted', () => {
    const outputs = { ...CLEAN, found: '1', deleted: '1' };
    const { content, level } = post({ outputs });
    assert.equal(level, 'ok');
    assert.equal(content.header, null);
    assert.deepEqual(content.opening, [
      ':wastebasket: *1 leftover scratch environment deleted in octo/example.* The job summary ' +
        'lists what was deleted. The log of the run that left one says why.',
    ]);
    const other = post({ outputs, option: { 'why-left': 'The job `e2e` left it.' } });
    assert.ok(other.content.text.endsWith('was deleted. The job `e2e` left it.'));
  });

  it('alerts about what it could not delete, however its job ended', () => {
    for (const ended of ['failure', 'cancelled', 'success']) {
      const option = { mentions: 'U0EXAMPLE1' };
      const { content, level, complete, what } = post({ outputs: COULD_NOT, ended, option });
      assert.equal(level, 'alert');
      assert.equal(complete, true);
      assert.equal(what, 'the alert of the sweep');
      assert.equal(
        content.header,
        ':rotating_light: Leftover scratch environments could not all be deleted: octo/example',
      );
      assert.deepEqual(content.opening, [
        ':x: *5 found, 3 deleted, 2 still there.* The job summary says what the API answered ' +
          'for each one that is still there. <@U0EXAMPLE1>',
      ]);
      assert.deepEqual(content.closing, [`<${GUIDE}|What to do>`]);
    }
  });

  it('says why it did not complete', () => {
    const cases: readonly (readonly [Record<string, string>, string, string])[] = [
      [{}, 'failure', 'The sweep job failed, and the sweep gave no result.'],
      [{}, 'cancelled', 'The sweep job was cancelled, and the sweep gave no result.'],
      [{}, 'skipped', 'The sweep job did not run, and the sweep gave no result.'],
      [{}, 'success', 'The sweep job passed, and the sweep gave no result.'],
      [{ exit: '2' }, 'failure', 'The API key is not set or is a wrong one, or the env'],
      [{ exit: '3' }, 'failure', 'The sweep ended with exit code 3, and the sweep job failed.'],
      [
        { ...COULD_NOT, failed: '0' },
        'failure',
        'The sweep ended with exit code 1, and the sweep job failed.',
      ],
      [{ exit: '0' }, 'success', 'The sweep gave no counts, and the sweep job passed.'],
      [
        { ...COULD_NOT, exit: '0' },
        'success',
        'The sweep passed, but its counts do not fit: 5 found, 3 deleted, 2 still there.',
      ],
      [
        { ...CLEAN, found: '3', deleted: '1' },
        'success',
        'The sweep passed, but its counts do not fit: 3 found, 1 deleted, 0 still there.',
      ],
      [
        { ...CLEAN, found: '3', deleted: '3', mode: 'list' },
        'success',
        'The sweep passed, but its counts do not fit: 3 found, 3 deleted, 0 still there.',
      ],
      [{ ...CLEAN, mode: '' }, 'success', 'The sweep did not say whether it deletes or only'],
      [CLEAN, 'failure', 'The sweep job failed after the sweep.'],
      [{ ...CLEAN, found: '1', deleted: '1' }, 'cancelled', 'The sweep job was cancelled after'],
    ];
    const end =
      'There is no result, which is not a clean one. Read the log and run the workflow again.';
    for (const [outputs, ended, why] of cases) {
      const { content, level, complete } = post({ outputs, ended });
      assert.equal(level, 'alert');
      assert.equal(complete, false);
      assert.equal(
        content.header,
        ':rotating_light: Scratch environment sweep did not complete: octo/example',
      );
      const [opening = ''] = content.opening;
      assert.ok(opening.startsWith(`:x: *The sweep did not run to its end.* ${why}`), opening);
      assert.ok(opening.endsWith(end), opening);
    }
  });

  it('takes the reason for exit code 2 from the configuration', () => {
    const option = { 'why-exit-2': '`DEMO_API_KEY` is not set' };
    const { content } = post({ outputs: { exit: '2' }, ended: 'failure', option });
    assert.match(content.text, /its end\. `DEMO_API_KEY` is not set\. There is no result/u);
  });

  it('takes the age as a number or as text', () => {
    const cases: readonly (readonly [unknown, string])[] = [
      [6, '6 hours'],
      ['6', '6 hours'],
      [1, '1 hour'],
      [0.5, '0.5 hours'],
    ];
    for (const [age, said] of cases) {
      const option = { 'max-age-hours': age };
      const { content } = post({ outputs: CLEAN, event: 'workflow_dispatch', option });
      assert.ok(content.text.endsWith(`: none older than ${said}.`), content.text);
    }
  });

  it('refuses what a sweep cannot give, without the value', () => {
    const refused: readonly (readonly [Given, string])[] = [
      [{ outputs: { ...CLEAN, failed: '' } }, ' gives only some of found, deleted and failed.'],
      [{ outputs: { ...CLEAN, found: 'two' } }, '.found does not give a whole number.'],
      [{ outputs: { ...CLEAN, deleted: '-1' } }, '.deleted does not give a whole number.'],
      [{ outputs: { ...CLEAN, exit: '0x1' } }, '.exit-code does not give a whole number.'],
      [{ outputs: { ...CLEAN, mode: 'all' } }, '.mode does not give one of delete, list, dry-run.'],
      [{ option: { 'max-age-hours': '0' } }, '.max-age-hours does not give a number of hours.'],
      [{ option: { 'max-age-hours': 0 } }, '.max-age-hours does not give a number of hours.'],
      [{ option: { 'max-age-hours': -6 } }, '.max-age-hours does not give a number of hours.'],
      [{ option: { 'max-age-hours': '6h' } }, '.max-age-hours does not give a number of hours.'],
      [{ option: { 'max-age-hours': null } }, '.max-age-hours does not give a number of hours.'],
    ];
    for (const [given, problem] of refused) {
      assert.throws(() => build(given), { name: 'InputError', message: `config${problem}` });
    }
  });

  it('refuses a configuration that names nothing', () => {
    const refused: readonly (readonly [Readonly<Record<string, unknown>>, RegExp])[] = [
      [{ job: 'other' }, /^needs has no job "other"\./u],
      [{ job: null }, /^config has no job$/u],
      [{ guide: null }, /^config has no guide$/u],
      [{ extra: 1 }, /^config has unknown keys: extra$/u],
    ];
    for (const [option, message] of refused) {
      assert.throws(() => build({ outputs: CLEAN, option }), { message });
    }
  });
});
