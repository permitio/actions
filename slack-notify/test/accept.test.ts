import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { finding } from '#slack-notify-test/invented';
import { acceptLine, acceptState, covers, readAcceptEntry } from '#slack-notify/accept';
import type { Finding } from '#slack-notify/finding';
import { Shape } from '#slack-notify/shape';

const ENTRY = { id: 'CVE-2099-0001', until: '2027-01-31', reason: 'No release has the fix' };

function read(entry: object = {}): ReturnType<typeof readAcceptEntry> {
  return readAcceptEntry(new Shape({ ...ENTRY, ...entry }, 'config.accept[0]'));
}

function at(day: string): Date {
  return new Date(`${day}T23:59:00Z`);
}

describe('readAcceptEntry', () => {
  it('refuses an entry that does not say what, why and until when', () => {
    const refused: readonly (readonly [object, RegExp])[] = [
      [{ id: '' }, /id is empty/u],
      [{ id: undefined }, /has no id/u],
      [{ reason: undefined }, /has no reason/u],
      [{ until: undefined }, /has no until/u],
      [{ until: 'never' }, /until is not a day/u],
      [{ until: '2027-02-30' }, /until is not a day/u],
      [{ until: '2027-1-3' }, /until is not a day/u],
      [{ expires: '2027-01-31' }, /unknown keys: expires/u],
      [{ slack: '<!channel>' }, /slack is not the ID of a Slack user/u],
      [{ package: 1 }, /package is not text/u],
    ];
    for (const [entry, message] of refused) {
      assert.throws(() => read(entry), { name: 'ShapeError', message });
    }
  });
});

describe('acceptState', () => {
  it('counts through the last day, in UTC', () => {
    const entry = read();
    const states = ['2026-12-31', '2027-01-01', '2027-01-31', '2027-02-01'].map((day) =>
      acceptState(entry, at(day), 30),
    );
    assert.deepEqual(states, ['accepted', 'ends-soon', 'ends-soon', 'expired']);
  });
});

describe('covers', () => {
  const FOUND: Finding = finding({ installed: ['1.0.0'], report: 'web' });
  const IDS = ['GHSA-aaaa', 'CVE-2099-0001'];

  it('takes any alias of the finding, whatever the case', () => {
    assert.ok(covers(read({ id: 'cve-2099-0001' }), FOUND, IDS));
    assert.ok(covers(read({ id: 'GHSA-aaaa' }), FOUND, IDS));
    assert.ok(!covers(read({ id: 'CVE-2099-000' }), FOUND, IDS));
  });

  it('does not take the CVE of another finding that an advisory joins with it', () => {
    const other = { ...FOUND, ids: ['CVE-2099-0002', 'GHSA-aaaa'] };
    const ids = [...IDS, 'CVE-2099-0002'];
    assert.ok(!covers(read({ id: 'CVE-2099-0001' }), other, ids));
    assert.ok(covers(read({ id: 'CVE-2099-0002' }), other, ids));
    assert.ok(covers(read({ id: 'GHSA-aaaa' }), other, ids));
    assert.ok(covers(read({ id: 'CVE-2099-0001' }), { ...FOUND, ids: ['GHSA-aaaa'] }, ids));
  });

  it('is only about what the entry names', () => {
    for (const entry of [{ package: 'Demo-Lib' }, { version: '1.0.0' }, { report: 'web' }]) {
      assert.ok(covers(read(entry), FOUND, IDS));
    }
    for (const entry of [{ package: 'demo' }, { version: '1.0' }, { report: 'api' }]) {
      assert.ok(!covers(read(entry), FOUND, IDS));
    }
  });

  it('is not about a finding that has other versions too, or none', () => {
    const entry = read({ version: '1.0.0' });
    assert.ok(!covers(entry, { ...FOUND, installed: ['1.0.0', '1.1.0'] }, IDS));
    assert.ok(!covers(entry, { ...FOUND, installed: [] }, IDS));
  });
});

describe('acceptLine', () => {
  it('has a reason of a few sentences in full', () => {
    const reason = `${'No release has the fix. '.repeat(16)}It is the last.`;
    assert.ok(acceptLine(read({ reason }), at('2026-12-01'), 30).endsWith(`: ${reason}`));
    const long = acceptLine(read({ reason: reason.repeat(2) }), at('2026-12-01'), 30);
    assert.ok(long.endsWith('…'));
  });

  const FULL = {
    package: 'demo-lib',
    version: '1.0.0',
    report: 'web',
    file: 'accept.json',
    owner: 'Octo Cat',
    slack: 'U0123ABCD',
  };

  it('says everything about the entry', () => {
    assert.equal(
      acceptLine(read(FULL), at('2026-12-01'), 30),
      ':white_check_mark: `CVE-2099-0001` `demo-lib` 1.0.0 in web until 2027-01-31 ' +
        '(61 days left) in `accept.json`: No release has the fix — Octo Cat',
    );
  });

  it('pings the owner of an entry that needs somebody', () => {
    const entry = read(FULL);
    assert.match(acceptLine(entry, at('2027-01-30'), 30), /^:hourglass:.*\(1 day left\).*<@U0/u);
    assert.match(acceptLine(entry, at('2027-01-31'), 30), /^:hourglass:.*\(ends today\).*<@U0/u);
    assert.match(acceptLine(entry, at('2027-02-02'), 30), /^:x:.*\(ended 2 days ago\).*<@U0/u);
    assert.match(
      acceptLine(entry, at('2026-12-01'), 30, true),
      /^:x:.*\(61 days left, matches no finding\).*<@U0/u,
    );
  });

  it('keeps hostile text inert', () => {
    const hostile = '<!channel> *b*\n`c` @here';
    const entry = read({ id: hostile, package: hostile, reason: hostile, owner: hostile });
    assert.doesNotMatch(acceptLine(entry, at('2027-01-01'), 30), /<|\n|@here|\*b\*\s`/u);
  });
});
