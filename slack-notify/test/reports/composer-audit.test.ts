import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { assertRefused, readReport } from '#slack-notify-test/reports/read-report';

type Fields = Readonly<Record<string, unknown>>;

const ADVISORY = {
  advisoryId: 'PKSA-aaaa-bbbb-cccc',
  packageName: 'demo/leftpad',
  affectedVersions: '>=1.0.0,<1.2.3|>=2.0.0,<2.0.1',
  title: 'Pads too much',
  cve: 'CVE-2027-0001',
  link: 'https://example.com/advisory',
  reportedAt: '2027-01-01T00:00:00+00:00',
  sources: [
    { name: 'GitHub', remoteId: 'GHSA-aaaa-bbbb-cccc' },
    { name: 'FriendsOfPHP/security-advisories', remoteId: 'demo/leftpad/2027-01-01.yaml' },
  ],
  severity: 'high',
};

/** PHP writes an empty object as an empty list. */
function report(changes: Fields = {}): Fields {
  return { advisories: [], abandoned: [], filter: [], cooldown: [], ...changes };
}

function vulnerable(changes: Fields = {}): Fields {
  return report({ advisories: { 'demo/leftpad': [{ ...ADVISORY, ...changes }] } });
}

function find(changes: Fields): Fields {
  return { ...readReport('composer-audit', vulnerable(changes)).findings[0] };
}

describe('composer-audit', () => {
  it('reads every field of an advisory', () => {
    assert.deepEqual(readReport('composer-audit', vulnerable()), {
      findings: [
        {
          severity: 'HIGH',
          score: null,
          ids: ['PKSA-aaaa-bbbb-cccc', 'CVE-2027-0001', 'GHSA-aaaa-bbbb-cccc'],
          url: 'https://example.com/advisory',
          title: 'Pads too much',
          package: 'demo/leftpad',
          installed: [],
          fix: '1.2.3, 2.0.1',
          advice: 'Affected versions: >=1.0.0,<1.2.3|>=2.0.0,<2.0.1',
          where: [],
        },
      ],
      scanned: '',
      incomplete: '',
      notes: [],
    });
  });

  it('reads a clean report', () => {
    assert.deepEqual(readReport('composer-audit', report()), {
      findings: [],
      scanned: '',
      incomplete: '',
      notes: [],
    });
  });

  it('reads an advisory without the optional fields', () => {
    const { severity, ids, url } = find({ severity: null, cve: null, link: null, sources: [] });
    assert.equal(severity, 'UNKNOWN');
    assert.deepEqual(ids, ['PKSA-aaaa-bbbb-cccc']);
    assert.equal(url, '');
  });

  it('gives an abandoned package as a finding that nobody rated', () => {
    const abandoned = { 'demo/oldpad': 'demo/leftpad', 'demo/gonepad': null };
    const { findings } = readReport('composer-audit', report({ abandoned }));
    const finding = {
      severity: 'UNKNOWN',
      score: null,
      ids: ['abandoned'],
      url: '',
      title: 'The package is abandoned',
      installed: [],
      where: [],
    };
    assert.deepEqual(findings, [
      { ...finding, package: 'demo/oldpad', advice: 'Replace it with demo/leftpad' },
      { ...finding, package: 'demo/gonepad', advice: '' },
    ]);
  });

  it('gives a package on a list of Composer, such as malware, as a finding that alerts', () => {
    const entry = {
      packageName: 'demo/badpad',
      listName: 'malware',
      constraint: '== 1.0.0.0',
      url: 'https://example.com/badpad',
      reason: 'It sends the environment away',
      id: 'DEMO-MAL-1',
      source: 'demo',
    };
    const bare = { ...entry, url: null, reason: null, id: null, source: null };
    const filter = { 'demo/badpad': [entry], 'demo/worsepad': [bare] };
    const listed = readReport('composer-audit', report({ filter }), { 'exit-code': '1' });
    const finding = {
      severity: 'UNKNOWN',
      level: 'alert',
      score: null,
      installed: [],
      advice: '',
      where: [],
    };
    assert.deepEqual(listed.findings, [
      {
        ...finding,
        ids: ['DEMO-MAL-1'],
        url: 'https://example.com/badpad',
        title: 'On the list malware: It sends the environment away',
        package: 'demo/badpad',
      },
      { ...finding, ids: [], url: '', title: 'On the list malware', package: 'demo/worsepad' },
    ]);
  });

  it('says what the audit leaves out', () => {
    const refused = 'curl error 7 while downloading https://user:private@example.com';
    const gaps = {
      cooldown: { 'demo/a': {}, 'demo/b': {} },
      'ignored-advisories': { 'demo/a': [{ ...ADVISORY, ignoreReason: null }] },
      'unreachable-repositories': [refused, refused, 'private'],
    };
    assert.equal(
      readReport('composer-audit', report(gaps)).incomplete,
      '2 packages in their cooldown, 1 package with ignored advisories, ' +
        '2 repositories that did not answer',
    );
  });

  it('refuses what is not a whole report', () => {
    const cases: readonly (readonly [unknown, string])[] = [
      ['', 'report is not JSON'],
      [{ error: 'private' }, 'report has an error of the scanner'],
      [{ ...report(), advisories: undefined }, 'report has no advisories'],
      [{ ...report(), abandoned: undefined }, 'report has no abandoned'],
      [{ ...report(), filter: undefined }, 'report has no filter'],
      [{ ...report(), cooldown: undefined }, 'report has no cooldown'],
      [report({ advisories: [ADVISORY] }), 'report.advisories is not an object'],
      [report({ advisories: {} }), 'report.advisories is empty, but not as Composer writes it'],
      [report({ advisories: { private: [] } }), 'report.advisories[0] is empty'],
      [report({ abandoned: { private: 3 } }), 'report.abandoned[0] is not text'],
    ];
    for (const [content, message] of cases) {
      assertRefused('composer-audit', content, message);
    }
  });

  it('refuses an advisory that is not whole, without a word of it in the error', () => {
    const cases: readonly (readonly [Fields, string])[] = [
      [{ packageName: 'private' }, '.packageName is not the package that has the advisory'],
      [{ advisoryId: '' }, '.advisoryId is empty'],
      [{ severity: 'private' }, '.severity is not one of critical, high, medium, low'],
    ];
    for (const [changes, message] of cases) {
      assertRefused('composer-audit', vulnerable(changes), `report.advisories[0][0]${message}`);
    }
  });

  it('refuses an exit code that does not agree with the report', () => {
    const message = 'part.exit-code does not agree with the report';
    const found = vulnerable();
    assert.equal(readReport('composer-audit', found, { 'exit-code': '1' }).findings.length, 1);
    assertRefused('composer-audit', found, message, { 'exit-code': '0' });
    assertRefused('composer-audit', report(), message, { 'exit-code': '1' });
  });
});
