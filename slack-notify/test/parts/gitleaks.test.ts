import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { evaluate, type Said, scanJob } from '#slack-notify-test/parts/evaluate';

const PART = { type: 'gitleaks', job: 'scan', count: '{needs.scan.outputs.leaks}' };
const ACCEPTS = { ...PART, new: '{needs.scan.outputs.new}' };

function scan(outputs: Readonly<Record<string, string>>, options = {}, result = 'success'): Said {
  return evaluate({ ...PART, ...options }, { needs: scanJob(result, outputs) });
}

describe('gitleaks', () => {
  it('has nothing to say about a clean history', () => {
    assert.deepEqual(scan({ leaks: '0' }), {
      level: 'ok',
      why: '',
      complete: true,
      produced: true,
      lines: [':white_check_mark: No finding in the history.'],
      lists: [],
    });
  });

  it('gives a notice for findings, or an alert where the workflow wants one', () => {
    const notice = scan({ leaks: '1' });
    assert.equal(notice.level, 'notice');
    assert.equal(notice.why, '1 gitleaks finding to review');
    assert.deepEqual(notice.lines, [':mag: 1 finding in the history to review.']);
    const alert = scan({ leaks: '12' }, { level: 'alert' });
    assert.equal(alert.level, 'alert');
    assert.equal(alert.why, '12 gitleaks findings to review');
    assert.deepEqual(alert.lines, [':rotating_light: 12 findings in the history to review.']);
  });

  it('gives no reason to post for accepted findings', () => {
    const { level, lines } = scan({ leaks: '4', new: '0' }, ACCEPTS);
    assert.equal(level, 'ok');
    assert.deepEqual(lines, [':white_check_mark: 4 findings in the history, all accepted.']);
  });

  it('tells new findings from accepted ones', () => {
    const { level, why, lines } = scan({ leaks: '4', new: '1' }, { ...ACCEPTS, level: 'alert' });
    assert.equal(level, 'alert');
    assert.equal(why, '1 new gitleaks finding to review');
    assert.deepEqual(lines, [
      ':rotating_light: 4 findings in the history: 1 new to review, 3 accepted.',
    ]);
  });

  it('alerts when there is no count, and says how the job ended', () => {
    const ended = {
      failure: 'The scan job failed. The history was not fully scanned.',
      cancelled: 'The scan job was cancelled. The history was not fully scanned.',
      skipped: 'The scan job did not run. The history was not scanned.',
      success: 'There is no count that can be read, so the result is not known.',
    };
    for (const [result, why] of Object.entries(ended)) {
      const said = scan({}, {}, result);
      assert.equal(said.level, 'alert');
      assert.equal(said.why, 'a gitleaks scan that did not complete');
      assert.equal(said.produced, false);
      assert.deepEqual(said.lines, [`:x: ${why} The run's log says why.`]);
    }
  });

  it('takes only digits for a count, and does not repeat what it cannot read', () => {
    for (const leaks of ['', ' ', '-1', '1.5', '1e3', '0x10', 'many', '9'.repeat(17), '<!here>']) {
      const said = scan({ leaks });
      assert.equal(said.why, 'a gitleaks scan that did not complete', leaks);
      assert.deepEqual(said.lines, [
        ":x: There is no count that can be read, so the result is not known. The run's log says why.",
      ]);
    }
  });

  it('does not call findings accepted when the new ones were not counted', () => {
    const { why, lines } = scan({ leaks: '4', new: '' }, ACCEPTS);
    assert.equal(why, 'a gitleaks scan that did not complete');
    assert.match(lines[0] ?? '', /It counted 4 findings in all\./u);
  });

  it('does not take more new findings than there are', () => {
    const { level, produced, lines } = scan({ leaks: '1', new: '2' }, ACCEPTS);
    assert.deepEqual([level, produced], ['alert', false]);
    assert.match(lines[0] ?? '', /It counted 2 new findings\. It counted 1 finding in all\./u);
  });

  it('tells a failed upload from a failed scan', () => {
    const { level, why, complete, produced, lines } = scan({ leaks: '2' }, {}, 'failure');
    assert.equal(level, 'alert');
    assert.equal(
      why,
      'a gitleaks job that did not finish after its count; 2 gitleaks findings to review',
    );
    assert.deepEqual([complete, produced], [false, true]);
    assert.equal(lines.length, 2);
    assert.match(lines[0] ?? '', /^:x: The scan job failed\. .*upload to code scanning may not/u);
    assert.equal(lines[1], ':mag: 2 findings in the history to review.');
  });

  it('says what the workflow has to say about a job that failed after its count', () => {
    const { level, lines } = scan(
      { leaks: '0' },
      { 'after-count': 'The report was not saved.' },
      'failure',
    );
    assert.equal(level, 'alert');
    assert.deepEqual(lines, [
      ':x: The scan job failed. The report was not saved.',
      ':white_check_mark: No finding in the history.',
    ]);
  });

  it('takes the outcome of one step of a job that also does other things', () => {
    const part = { ...PART, job: [], step: 'needs.scan.outputs.history' };
    const said = (history: string): Said =>
      evaluate(part, { needs: scanJob('failure', { history }) });
    assert.match(said('failure').lines[0] ?? '', /^:x: The history step of the scan job failed\./u);
    assert.match(said('').lines[0] ?? '', /The history step of the scan job did not run\./u);
    const passed = evaluate(part, {
      needs: scanJob('failure', { history: 'success', leaks: '0' }),
    });
    assert.equal(passed.level, 'ok');
  });

  it('refuses a configuration that it does not know', () => {
    const refused: readonly (readonly [object, RegExp])[] = [
      [{ level: 'ok' }, /^parts\[0\]\.level is not one of alert, notice$/u],
      [{ counts: '1' }, /^parts\[0\] has unknown keys: counts$/u],
      [{ count: null }, /^parts\[0\] has no count$/u],
      [{ public: true }, /^parts\[0\]\.public does not apply: this part has only counts/u],
      [{ step: 'needs.other.outputs.history' }, /^needs has no job "other"/u],
      [{ step: 'needs.scan.outputs.leaks' }, /leaks is not one of success, failure/u],
    ];
    for (const [options, message] of refused) {
      assert.throws(() => scan({ leaks: '<token>' }, options), { message });
    }
  });
});
