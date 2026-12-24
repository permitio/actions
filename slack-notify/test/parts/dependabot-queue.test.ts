import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { evaluate, type Said, scanJob } from '#slack-notify-test/parts/evaluate';

const NOT_COUNTED = 'a Dependabot queue that was not counted';
const COUNTS = {
  type: 'dependabot-queue',
  job: 'scan',
  open: '{needs.scan.outputs.open}',
  'oldest-days': '{needs.scan.outputs.oldest}',
};

function counts(open: string, oldest: string, options = {}, result = 'success'): Said {
  return evaluate({ ...COUNTS, ...options }, { needs: scanJob(result, { open, oldest }) });
}

describe('dependabot-queue from counts', () => {
  it('has nothing to say about an empty queue', () => {
    for (const oldest of ['', '0']) {
      const said = counts('0', oldest);
      assert.deepEqual([said.level, said.produced, said.complete], ['ok', null, true]);
      assert.deepEqual(said.lines, [':white_check_mark: No open pull request.']);
    }
  });

  it('counts the pull requests, with the age of the oldest', () => {
    assert.deepEqual(counts('1', '0').lines, [
      ':inbox_tray: 1 open pull request, the oldest less than a day old.',
    ]);
    assert.deepEqual(counts('3', '1').lines, [
      ':inbox_tray: 3 open pull requests, the oldest 1 day old.',
    ]);
  });

  it('warns after 7 days, and gives the level that the workflow wants', () => {
    const wanted = [
      ['ok', '', ':warning:'],
      ['notice', 'a Dependabot pull request open for 8 days', ':warning:'],
      ['alert', 'a Dependabot pull request open for 8 days', ':rotating_light:'],
    ] as const;
    for (const [overdue, why, emoji] of wanted) {
      const said = counts('3', '8', { overdue });
      assert.deepEqual([said.level, said.why], [overdue, why]);
      assert.deepEqual(said.lines, [`${emoji} 3 open pull requests, the oldest 8 days old.`]);
      assert.equal(counts('3', '7', { overdue }).level, 'ok');
    }
    assert.equal(counts('3', '8').level, 'ok');
  });

  it('takes another number of days', () => {
    const options = { overdue: 'notice', 'overdue-after': 14 };
    assert.equal(counts('3', '14', options).level, 'ok');
    assert.equal(counts('3', '15', options).level, 'notice');
    assert.equal(
      counts('1', '1', { overdue: 'notice', 'overdue-after': 0 }).why,
      'a Dependabot pull request open for 1 day',
    );
  });

  it('alerts when the queue was not counted or the counts contradict each other', () => {
    const refused = [
      ['', '', "The pull requests were not counted. The run's log says why."],
      ['some', '3', "The pull requests were not counted. The run's log says why."],
      ['2', '', '2 pull requests are open, but the age of the oldest is not known.'],
      ['1', '<!here>', '1 pull request is open, but the age of the oldest is not known.'],
      ['0', '4', '0 pull requests are open, but the oldest is 4 days old.'],
    ] as const;
    for (const [open, oldest, why] of refused) {
      const said = counts(open, oldest);
      assert.deepEqual([said.level, said.why, said.complete], ['alert', NOT_COUNTED, false]);
      assert.deepEqual(said.lines, [`:x: ${why}`]);
    }
  });

  it('does not use the counts of a job that did not pass', () => {
    const said = counts('0', '', {}, 'failure');
    assert.deepEqual([said.level, said.why], ['alert', NOT_COUNTED]);
    assert.deepEqual(said.lines, [":x: The scan job failed. The run's log says why."]);
  });
});

const NOW = '2027-01-10T06:00:00Z';

function pull(number: number, createdAt: string, title = 'Bump demo'): object {
  return { number, title, url: `https://github.com/octo/example/pull/${number}`, createdAt };
}

function list(content: unknown, options = {}): Said {
  const text = typeof content === 'string' ? content : JSON.stringify(content);
  return evaluate(
    { type: 'dependabot-queue', file: 'queue.json', ...options },
    { files: { 'queue.json': text } },
  );
}

describe('dependabot-queue from a list', () => {
  it('has nothing to say about an empty list', () => {
    const { level, lines, lists } = list([]);
    assert.equal(level, 'ok');
    assert.deepEqual([lines, lists], [[':white_check_mark: No open pull request.'], []]);
  });

  it('lists the pull requests from the oldest, and marks the overdue ones', () => {
    const said = list(
      [
        pull(5, '2027-01-09T07:00:00Z'),
        pull(4, '2027-01-03T06:00:00Z'),
        pull(3, '2027-01-02T06:00:00Z'),
        pull(2, '2027-01-02T06:00:00Z'),
      ],
      { overdue: 'notice', title: 'Updates of *demo*' },
    );
    assert.deepEqual([said.level, said.why], ['notice', '2 overdue Dependabot pull requests']);
    assert.deepEqual(said.lines, [':warning: 4 open pull requests, the oldest 8 days old.']);
    const url = 'https://github.com/octo/example/pull';
    assert.deepEqual(said.lists, [
      {
        title: '*Updates of demo*',
        lines: [
          `• :warning: <${url}/2|#2 Bump demo>, opened 2027-01-02 (8 days ago)`,
          `• :warning: <${url}/3|#3 Bump demo>, opened 2027-01-02 (8 days ago)`,
          `• <${url}/4|#4 Bump demo>, opened 2027-01-03 (7 days ago)`,
          `• <${url}/5|#5 Bump demo>, opened 2027-01-09 (0 days ago)`,
        ],
        max: 100,
      },
    ]);
  });

  it('puts one with a date that cannot be read first, as an overdue one', () => {
    const said = list([pull(1, '2027-01-09T06:00:00Z'), pull(2, 'soon <!here>')], {
      overdue: 'alert',
    });
    assert.deepEqual([said.level, said.why], ['alert', '1 overdue Dependabot pull request']);
    assert.deepEqual(said.lines, [':rotating_light: 2 open pull requests, the oldest 1 day old.']);
    assert.match(said.lists[0]?.lines[0] ?? '', /#2 .*, opened on a date that could not be read$/u);
  });

  it('keeps the title of a pull request from linking, formatting or pinging', () => {
    const hostile = '<!channel> @here *a* <https://evil.example|b>\n• forged';
    const [line] = list([{ ...pull(1, NOW, hostile), url: 'http://evil.example' }]).lists[0]
      ?.lines ?? [''];
    assert.equal(
      line,
      '• #1 &lt;!channel&gt; @\u200Bhere ∗a∗ &lt;https://evil.example|b&gt; • forged, ' +
        'opened 2027-01-10 (0 days ago)',
    );
  });

  it('alerts when the list cannot be read, and does not show its content', () => {
    const broken = {
      'queue.json is not JSON': '<token>',
      'queue.json is not a list': { message: '<token>' },
      'queue.json[0] is not an object': ['<token>'],
      'queue.json[0].number is not a whole number from 0': [{ ...pull(1, NOW), number: '<token>' }],
      'queue.json[0] has no title': [{ ...pull(1, NOW), title: null }],
      'queue.json[1] has no url': [pull(1, NOW), { ...pull(2, NOW), url: undefined }],
      'queue.json[0].createdAt is not text': [{ ...pull(1, NOW), createdAt: 7 }],
    };
    for (const [why, content] of Object.entries(broken)) {
      const said = list(content);
      assert.deepEqual([said.level, said.why, said.complete], ['alert', NOT_COUNTED, false]);
      assert.deepEqual(said.lines, [`:x: It could not be read: ${why}.`]);
    }
  });

  it('alerts when there is no list, or the step that writes it did not pass', () => {
    const part = { type: 'dependabot-queue', file: 'queue.json', step: 'queue' };
    const steps = { queue: { outcome: 'success' } };
    const line = (given: Parameters<typeof evaluate>[1]): string | undefined => {
      const said = evaluate(part, given);
      assert.equal(said.why, NOT_COUNTED);
      return said.lines[0];
    };
    assert.equal(line({ steps }), ":x: There is no file `queue.json`. The run's log says why.");
    assert.equal(
      line({ steps, files: { 'queue.json': { why: 'it is too large' } } }),
      ':x: `queue.json` is not readable: it is too large.',
    );
    const files = { 'queue.json': '[]' };
    assert.equal(
      line({ steps: { queue: { outcome: 'failure' } }, files }),
      ":x: The queue step failed. The run's log says why.",
    );
    assert.equal(line({ files }), ":x: The queue step did not run. The run's log says why.");
  });

  it('refuses a configuration that it does not know', () => {
    const refused: readonly (readonly [object, string])[] = [
      [{ overdue: 'warn' }, 'parts[0].overdue is not one of alert, notice, ok'],
      [{ 'overdue-after': '7' }, 'parts[0].overdue-after is not a whole number from 0'],
      [{ file: '{needs.scan.outputs.file}' }, 'parts[0].file is empty'],
      [{ limit: 3 }, 'parts[0] has unknown keys: limit'],
      [{ file: null }, 'parts[0] has no open'],
      [{ file: null, open: '1' }, 'parts[0] has no oldest-days'],
    ];
    for (const [options, message] of refused) {
      assert.throws(
        () =>
          evaluate(
            { type: 'dependabot-queue', file: 'a', ...options },
            { needs: scanJob('success') },
          ),
        { name: 'ShapeError', message },
      );
    }
  });
});
