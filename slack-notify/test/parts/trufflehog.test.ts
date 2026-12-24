import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { evaluate, type Said, scanJob } from '#slack-notify-test/parts/evaluate';

const PART = { type: 'trufflehog', job: 'scan', count: '{needs.scan.outputs.verified}' };

function scan(outputs: Readonly<Record<string, string>>, options = {}, result = 'success'): Said {
  return evaluate({ ...PART, ...options }, { needs: scanJob(result, outputs) });
}

const TWO =
  ':rotating_light: 2 secrets in the history still work. Revoke each one where it was issued.';
const INCOMPLETE = 'a TruffleHog scan that did not complete';

describe('trufflehog', () => {
  it('has nothing to say about a history without a verified secret', () => {
    assert.deepEqual(scan({ verified: '0' }), {
      level: 'ok',
      why: '',
      complete: true,
      produced: true,
      lines: [':white_check_mark: No verified secret in the history.'],
      lists: [],
    });
  });

  it('alerts for a verified secret, also when its job failed because of it', () => {
    for (const result of ['success', 'failure']) {
      const said = scan({ verified: '2' }, {}, result);
      assert.equal(said.level, 'alert');
      assert.equal(said.why, '2 verified secrets');
      assert.equal(said.complete, true);
      assert.deepEqual(said.lines, [TWO]);
    }
    const [one] = scan({ verified: '1' }).lines;
    assert.match(one ?? '', /^:rotating_light: 1 secret in the history still works\./u);
  });

  it('shows the secrets of a scan that was cancelled, and that it did not complete', () => {
    const said = scan({ verified: '2' }, {}, 'cancelled');
    assert.equal(said.why, `2 verified secrets; ${INCOMPLETE}`);
    assert.deepEqual([said.complete, said.produced], [false, true]);
    assert.equal(said.lines[0], TWO);
    assert.match(said.lines[1] ?? '', /^:x: The scan job was cancelled\. .*not fully scanned\./u);
  });

  it('does not take a count of 0 from a job that did not pass for a result', () => {
    for (const result of ['failure', 'cancelled', 'skipped']) {
      const said = scan({ verified: '0' }, {}, result);
      assert.deepEqual([said.level, said.why, said.produced], ['alert', INCOMPLETE, false], result);
      assert.equal(said.lines.length, 1);
      assert.match(said.lines[0] ?? '', /^:x: The scan job /u);
    }
  });

  it('alerts when there is no count', () => {
    for (const verified of ['', 'none', '-1']) {
      const said = scan({ verified });
      assert.deepEqual([said.level, said.why, said.produced], ['alert', INCOMPLETE, false]);
      assert.match(said.lines[0] ?? '', /^:x: There is no count that can be read/u);
    }
  });

  it('knows from the scan itself whether it finished', () => {
    const complete = { complete: '{needs.scan.outputs.done}' };
    assert.equal(scan({ verified: '0', done: 'true' }, complete).level, 'ok');
    assert.equal(scan({ verified: '2', done: 'true' }, complete, 'cancelled').complete, true);
    for (const done of ['false', '']) {
      const said = scan({ verified: '0', done }, complete);
      assert.deepEqual([said.level, said.why], ['alert', INCOMPLETE]);
      assert.match(said.lines[0] ?? '', /^:x: The scan did not finish/u);
    }
  });

  describe('candidates that could not be verified', () => {
    const options = { unverified: '{needs.scan.outputs.unknown}' };

    it('alerts, as they may still work', () => {
      const said = scan({ verified: '0', unknown: '3' }, options);
      assert.equal(said.level, 'alert');
      assert.equal(said.why, '3 secret candidates that TruffleHog could not verify');
      assert.deepEqual(said.lines, [
        ':warning: 3 secret candidates could not be verified, so they may still work. ' +
          'Run the workflow again.',
      ]);
    });

    it('gives a notice and the advice where the workflow wants that', () => {
      const said = scan(
        { verified: '0', unknown: '1' },
        { ...options, 'unverified-level': 'notice', 'when-unverified': 'See the guide.' },
      );
      assert.equal(said.level, 'notice');
      assert.deepEqual(said.lines, [
        ':warning: 1 secret candidate could not be verified, so it may still work. See the guide.',
      ]);
    });

    it('has nothing to say about none, and alerts when they were not counted', () => {
      assert.equal(scan({ verified: '0', unknown: '0' }, options).level, 'ok');
      const said = scan({ verified: '0', unknown: '' }, options);
      assert.deepEqual([said.level, said.why], ['alert', INCOMPLETE]);
      assert.match(said.lines[0] ?? '', /not known how many candidates/u);
    });
  });

  describe('the message with the places', () => {
    const options = {
      locations: '{needs.scan.outputs.posted}',
      'when-not-posted': 'Run `demo secrets` in a clone.',
    };
    const NOT_POSTED = 'a post of where the secrets are that did not succeed';

    it('says that it was posted before this one', () => {
      const said = scan({ verified: '2', posted: 'success' }, options, 'failure');
      assert.equal(said.why, '2 verified secrets');
      assert.deepEqual(said.lines, [TWO, 'Where each one is was posted before this message.']);
    });

    it('says how to see the places when it was not posted', () => {
      const ended = { failure: 'failed', cancelled: 'was cancelled', skipped: 'did not run' };
      for (const [posted, how] of Object.entries(ended)) {
        const said = scan({ verified: '2', posted }, options, 'failure');
        assert.equal(said.why, `2 verified secrets; ${NOT_POSTED}`);
        assert.equal(said.complete, false);
        assert.equal(
          said.lines[1],
          `:x: Where the secrets are was not posted: that step ${how}. ` +
            'Run `demo secrets` in a clone.',
        );
      }
      assert.match(scan({ verified: '2' }, options).lines[1] ?? '', /that step did not run\./u);
    });

    it('is not expected without a secret, but its failure still shows', () => {
      assert.equal(scan({ verified: '0', posted: 'skipped' }, options).level, 'ok');
      assert.equal(scan({ verified: '0', posted: '' }, options).level, 'ok');
      assert.equal(scan({ verified: '0', posted: 'failure' }, options).why, NOT_POSTED);
    });
  });

  it('refuses a configuration that it does not know', () => {
    const refused: readonly (readonly [object, string])[] = [
      [{ 'unverified-level': 'ok' }, 'parts[0].unverified-level is not one of alert, notice'],
      [{ level: 'alert' }, 'parts[0] has unknown keys: level'],
      [{ count: null }, 'parts[0] has no count'],
      [
        { public: true },
        'parts[0].public does not apply: ' +
          'this part has only counts, which the job summary always shows',
      ],
      [
        { locations: '{needs.scan.outputs.odd}' },
        'parts[0].locations does not give the result of a step',
      ],
    ];
    for (const [options, message] of refused) {
      assert.throws(
        () =>
          scan({ verified: '1', unknown: '1', odd: '<token>' }, { unverified: '1', ...options }),
        {
          name: 'ShapeError',
          message,
        },
      );
    }
  });
});
