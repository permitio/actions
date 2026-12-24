import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { evaluate, type Said, scanJob } from '#slack-notify-test/parts/evaluate';

const URL = 'https://github.com/octo/example/actions/runs/7';
const RUN = {
  conclusion: 'success',
  status: 'completed',
  url: URL,
  createdAt: '2027-01-07T05:00:00Z',
};

function last(content: unknown, options = {}): Said {
  const text = typeof content === 'string' ? content : JSON.stringify(content);
  return evaluate(
    { type: 'last-run', file: 'runs.json', ...options },
    { files: { 'runs.json': text } },
  );
}

describe('last-run', () => {
  it('has nothing to say about a run that passed', () => {
    assert.deepEqual(last([RUN], { 'max-age-days': 3 }), {
      level: 'ok',
      why: '',
      complete: true,
      produced: null,
      lines: [`:white_check_mark: <${URL}|success> on 2027-01-07, 3 days ago.`],
      lists: [],
    });
  });

  it('takes the first run of the list, which is the newest', () => {
    const older = { ...RUN, conclusion: 'failure', createdAt: '2027-01-01T05:00:00Z' };
    assert.equal(last([RUN, older]).level, 'ok');
  });

  it('gives a notice for a run that did not pass', () => {
    const said = last([{ ...RUN, conclusion: 'timed_out' }]);
    assert.deepEqual(
      [said.level, said.why],
      ['notice', 'a last run that did not pass (timed out)'],
    );
    assert.deepEqual(said.lines, [`:x: <${URL}|timed out> on 2027-01-07, 3 days ago.`]);
  });

  it('gives a notice for a run that goes on', () => {
    for (const conclusion of ['', null, undefined]) {
      const run = { ...RUN, conclusion, status: 'in_progress', createdAt: '2027-01-10T05:00:00Z' };
      const said = last([run]);
      assert.deepEqual([said.level, said.why], ['notice', 'a last run that has not ended']);
      assert.deepEqual(said.lines, [
        `:hourglass_flowing_sand: <${URL}|in progress> on 2027-01-10, less than a day ago.`,
      ]);
    }
  });

  it('gives a notice for a run that is too old, also when it passed', () => {
    const said = last([RUN], { 'max-age-days': 2 });
    assert.deepEqual([said.level, said.why], ['notice', 'a last run from 3 days ago']);
    assert.deepEqual(said.lines, [
      `:warning: <${URL}|success> on 2027-01-07, 3 days ago, which is more than 2 days.`,
    ]);
    const failed = last([{ ...RUN, conclusion: 'failure' }], { 'max-age-days': 2 });
    assert.equal(failed.why, 'a last run that did not pass (failure); a last run from 3 days ago');
  });

  it('gives a notice when there is no run', () => {
    const said = last([]);
    assert.deepEqual([said.level, said.why], ['notice', 'a workflow without a run']);
    assert.deepEqual(said.lines, [':warning: There is no run.']);
  });

  it('alerts for a date that cannot be read', () => {
    const said = last([{ ...RUN, createdAt: '<!here>' }]);
    assert.deepEqual(
      [said.level, said.why, said.complete],
      ['alert', 'a last run on a date that could not be read', false],
    );
    assert.deepEqual(said.lines, [`:x: <${URL}|success> on a date that could not be read.`]);
  });

  it('keeps the text of a run from linking or pinging', () => {
    const [line] = last([
      { ...RUN, conclusion: '<!channel> *x*', url: 'http://evil.example' },
    ]).lines;
    assert.equal(line, ':x: &lt;!channel&gt; ∗x∗ on 2027-01-07, 3 days ago.');
  });

  it('alerts when the list cannot be read, and does not show its content', () => {
    const broken = {
      'runs.json is not JSON': '<token>',
      'runs.json is not a list': { message: '<token>' },
      'runs.json[0] has no url': [{ ...RUN, url: null }],
      'runs.json[0] has no createdAt': [{ ...RUN, createdAt: null }],
      'runs.json[0].conclusion is not text': [{ ...RUN, conclusion: 1 }],
    };
    for (const [why, content] of Object.entries(broken)) {
      const said = last(content);
      assert.deepEqual(
        [said.level, said.why, said.complete],
        ['alert', 'a last run that could not be read', false],
      );
      assert.deepEqual(said.lines, [`:x: It could not be read: ${why}.`]);
    }
    const missing = evaluate({ type: 'last-run', file: 'runs.json' });
    assert.deepEqual(missing.lines, [":x: There is no file `runs.json`. The run's log says why."]);
  });

  it('refuses a configuration without a file', () => {
    const part = { type: 'last-run', job: 'scan' };
    assert.throws(() => evaluate(part, { needs: scanJob('failure') }), {
      message: 'parts[0] has no file',
    });
  });
});
