import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { evaluate, type Said, scanJob } from '#slack-notify-test/parts/evaluate';

const NO_RESULT = 'a waiver check without a result';

function entry(id: string, until: string, more = {}): object {
  return { id, until, reason: 'Not reachable.', ...more };
}

function check(content: unknown, options = {}): Said {
  const text = typeof content === 'string' ? content : JSON.stringify(content);
  return evaluate(
    { type: 'waivers', title: 'Waivers', file: 'waivers.json', ...options },
    { files: { 'waivers.json': text } },
  );
}

describe('waivers', () => {
  it('has nothing to say when nothing is waived', () => {
    assert.deepEqual(check({ entries: [] }), {
      level: 'ok',
      why: '',
      complete: true,
      produced: null,
      lines: [':white_check_mark: No waiver.'],
      lists: [],
    });
  });

  it('gives a notice for an accepted waiver, and lists it without a ping', () => {
    const more = { package: 'demo', file: 'audit.toml', owner: 'Mona', slack: 'U0123456789' };
    const said = check({ entries: [entry('CVE-2099-1', '2027-06-30', more)] });
    assert.deepEqual([said.level, said.why, said.complete], ['notice', '1 accepted waiver', true]);
    assert.deepEqual(said.lines, [
      ':white_check_mark: 1 waiver in force, none ends within 30 days.',
    ]);
    assert.deepEqual(said.lists, [
      {
        title: '*Waivers: accepted*',
        lines: [
          ':white_check_mark: `CVE-2099-1` `demo` until 2027-06-30 (171 days left) in ' +
            '`audit.toml`: Not reachable. — Mona',
        ],
        max: 20,
      },
    ]);
  });

  it('lists or counts the accepted ones without a reason to post where that is wanted', () => {
    const content = { entries: [entry('CVE-2099-1', '2027-06-30')] };
    const listed = check(content, { accepted: 'list' });
    assert.deepEqual([listed.level, listed.lists.length], ['ok', 1]);
    const count = check(content, { accepted: 'count' });
    assert.deepEqual([count.level, count.lists.length], ['ok', 0]);
    assert.deepEqual(count.lines, listed.lines);
  });

  it('gives a notice for a waiver that ends soon, and pings its owner', () => {
    const slack = { owner: 'Mona', slack: 'U0123456789' };
    const said = check({
      entries: [
        entry('CVE-2099-3', '2027-02-09'),
        entry('CVE-2099-4', '2027-02-10'),
        entry('CVE-2099-2', '2027-01-10', slack),
      ],
    });
    assert.equal(said.level, 'notice');
    assert.equal(said.why, '2 waivers that end within 30 days; 1 accepted waiver');
    assert.deepEqual(said.lines, [':hourglass: 3 waivers in force, 2 end within 30 days.']);
    assert.deepEqual(said.lists[0]?.lines, [
      ':hourglass: `CVE-2099-2` until 2027-01-10 (ends today): Not reachable. — <@U0123456789>',
      ':hourglass: `CVE-2099-3` until 2027-02-09 (30 days left): Not reachable.',
    ]);
    assert.equal(said.lists[0]?.title, '*Waivers: to fix or renew*');
  });

  it('takes another number of days', () => {
    const content = { entries: [entry('CVE-2099-1', '2027-01-20')] };
    assert.equal(check(content, { 'warn-days': 9 }).why, '1 accepted waiver');
    const said = check(content, { 'warn-days': 10, accepted: 'count' });
    assert.equal(said.why, '1 waiver that ends within 10 days');
    assert.deepEqual(said.lines, [':hourglass: 1 waiver in force, 1 ends within 10 days.']);
  });

  it('alerts for an expired waiver', () => {
    const said = check({ entries: [entry('CVE-2099-1', '2027-01-09')] });
    assert.deepEqual(
      [said.level, said.why, said.complete],
      ['alert', '1 waiver to fix or renew', true],
    );
    assert.deepEqual(said.lines, [':rotating_light: 1 waiver to fix or renew, listed below.']);
    assert.deepEqual(said.lists[0]?.lines, [
      ':x: `CVE-2099-1` until 2027-01-09 (ended 1 day ago): Not reachable.',
    ]);
  });

  it('alerts for a problem that the workflow found, before the expired ones', () => {
    const said = check({
      entries: [entry('CVE-2099-1', '2027-01-01')],
      problems: [
        { text: 'CVE-2099-2 is not in the other file.', owner: 'Mona' },
        { text: 'CVE-2099-3 matches nothing.', owner: 'Mona', slack: 'W0123456789' },
        { text: 'CVE-2099-4 has no ticket.' },
      ],
    });
    assert.equal(said.why, '4 waivers to fix or renew');
    assert.deepEqual(said.lists[0]?.lines, [
      ':x: CVE-2099-2 is not in the other file. — Mona',
      ':x: CVE-2099-3 matches nothing. — <@W0123456789>',
      ':x: CVE-2099-4 has no ticket.',
      ':x: `CVE-2099-1` until 2027-01-01 (ended 9 days ago): Not reachable.',
    ]);
  });

  it('shows an entry that breaks a rule as a problem, and the others as they are', () => {
    const broken = {
      'has no reason': entry('A', '2027-06-30', { reason: undefined }),
      '.reason is empty': entry('A', '2027-06-30', { reason: ' ' }),
      'has no until': entry('A', '2027-06-30', { until: null }),
      '.until is not a day such as 2027-01-31': entry('A', '2027-02-30'),
      '.id is empty': entry('', '2027-06-30'),
      '.slack is not the ID of a Slack user': entry('A', '2027-06-30', { slack: '!channel' }),
      'has unknown keys: expires': entry('A', '2027-06-30', { expires: '<token>' }),
      'is not an object': '<token>',
    };
    for (const [why, item] of Object.entries(broken)) {
      const said = check({ entries: [item, entry('B', '2027-06-30')] });
      assert.equal(said.why, '1 waiver to fix or renew; 1 accepted waiver', why);
      const place = `waivers.json.entries[0]${why.startsWith('.') ? '' : ' '}`;
      assert.deepEqual(said.lists[0]?.lines, [`:x: ${place}${why}.`]);
      assert.equal(said.lists[1]?.lines.length, 1);
    }
  });

  it('keeps the text of a waiver from linking, formatting or pinging', () => {
    const hostile = '<!channel> @here *a* `b`\n<https://evil.example|c>';
    const more = { package: hostile, file: hostile, reason: hostile, owner: hostile };
    const said = check({
      entries: [entry(hostile, '2027-01-01', more)],
      problems: [{ text: hostile, owner: hostile }],
    });
    const lines = said.lists.flatMap((list) => list.lines);
    assert.equal(lines.length, 2);
    for (const line of lines) {
      assert.doesNotMatch(line, /<|\n|@here/u);
      assert.doesNotMatch(line.replaceAll(/`[^`]*`/gu, ''), /[*`]/u);
    }
  });

  it('alerts when the file cannot be read, and does not show its content', () => {
    const broken = {
      'waivers.json is not JSON': '<token>',
      'waivers.json is not an object': ['<token>'],
      'waivers.json has no entries': {},
      'waivers.json.entries is not a list': { entries: '<token>' },
      'waivers.json has unknown keys: waivers': { entries: [], waivers: [] },
      'waivers.json.problems[0] has no text': { entries: [], problems: [{}] },
      'waivers.json.problems[0].slack is not the ID of a Slack user': {
        entries: [],
        problems: [{ text: 'A', slack: '<token>' }],
      },
    };
    for (const [why, content] of Object.entries(broken)) {
      const said = check(content);
      assert.deepEqual([said.level, said.why, said.complete], ['alert', NO_RESULT, false], why);
      assert.deepEqual(said.lines, [`:x: It could not be read: ${why}.`]);
    }
  });

  it('has no full result when some waivers could not be read, and shows the others', () => {
    const incomplete = ['b.json is *not* JSON', 'c.json is missing'];
    const line = ':x: Not every waiver could be read: b.json is ∗not∗ JSON; c.json is missing.';
    const none = check({ entries: [], incomplete });
    assert.deepEqual([none.level, none.complete], ['alert', false]);
    assert.equal(none.why, 'a waiver check without a full result');
    assert.deepEqual(none.lines, [line]);
    const some = check({ entries: [entry('CVE-2099-1', '2027-01-09')], incomplete });
    assert.equal(some.why, 'a waiver check without a full result; 1 waiver to fix or renew');
    assert.deepEqual(some.lines, [
      line,
      ':rotating_light: 1 waiver to fix or renew, listed below.',
    ]);
    assert.equal(check({ entries: [], incomplete: [] }).complete, true);
  });

  it('alerts when there is no file, or the job that writes it did not pass', () => {
    const part = { type: 'waivers', file: 'waivers.json', job: 'scan' };
    const missing = evaluate(part, { needs: scanJob('success') });
    assert.equal(missing.why, NO_RESULT);
    assert.deepEqual(missing.lines, [
      ":x: There is no file `waivers.json`. The run's log says why.",
    ]);
    const files = { 'waivers.json': '{"entries":[]}' };
    const stale = evaluate(part, { needs: scanJob('cancelled'), files });
    assert.equal(stale.why, NO_RESULT);
    assert.deepEqual(stale.lines, [":x: The scan job was cancelled. The run's log says why."]);
  });

  it('refuses a configuration that it does not know', () => {
    const refused: readonly (readonly [object, string])[] = [
      [{ accepted: 'alert' }, 'parts[0].accepted is not one of notice, list, count'],
      [{ 'warn-days': -1 }, 'parts[0].warn-days is not a whole number from 0'],
      [{ days: 3 }, 'parts[0] has unknown keys: days'],
    ];
    for (const [options, message] of refused) {
      assert.throws(() => check({ entries: [] }, options), { name: 'ShapeError', message });
    }
  });
});
