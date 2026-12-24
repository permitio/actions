import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { assertRefused, readReport } from '#slack-notify-test/reports/read-report';

type Fields = Readonly<Record<string, unknown>>;

const PACKAGE = { name: 'demo:leftpad', version: '1.0.0', ecosystem: 'Maven' };
const CLEAN = { package: { name: 'demo:rightpad', version: '2.0.0', ecosystem: 'Maven' } };
const EVENTS = [{ introduced: '0' }, { fixed: '1.2.3' }, { introduced: '2.0.0' }];
const GITHUB = {
  id: 'GHSA-aaaa-bbbb-cccc',
  aliases: ['CVE-2027-0001'],
  summary: 'Pads too much',
  database_specific: { severity: 'MODERATE' },
  affected: [
    { package: PACKAGE, ranges: [{ type: 'ECOSYSTEM', events: EVENTS }] },
    {
      package: { name: 'demo:other' },
      ranges: [{ type: 'ECOSYSTEM', events: [{ fixed: '1.1' }] }],
    },
  ],
};
const OTHER = { id: 'DEMO-2027-1', details: '## Impact\nPads.' };
const GROUP = {
  ids: ['GHSA-aaaa-bbbb-cccc', 'DEMO-2027-1'],
  aliases: ['CVE-2027-0001', 'DEMO-2027-1'],
  max_severity: '8.2',
};

function vulnerable(changes: Fields = {}): Fields {
  return { package: PACKAGE, vulnerabilities: [GITHUB, OTHER], groups: [GROUP], ...changes };
}

function report(packages: readonly Fields[], path = 'gradle.lockfile'): Fields {
  return { results: [{ source: { path, type: 'lockfile' }, packages }] };
}

/** The finding of one advisory with `changes`, and `score` as the score of its group. */
function find(changes: Fields, score = '8.2'): Fields {
  const vulnerability = { ...GITHUB, ...changes };
  const group = { ids: [vulnerability.id], max_severity: score };
  const affected = vulnerable({ vulnerabilities: [vulnerability], groups: [group] });
  return { ...readReport('osv-scanner', report([affected])).findings[0] };
}

function fixOf(events: readonly Fields[], type = 'SEMVER'): unknown {
  const finding = find({ affected: [{ package: PACKAGE, ranges: [{ type, events }] }] });
  return 'fix' in finding ? finding['fix'] : 'unknown';
}

function rating(word: string | null, score: string): unknown {
  const { severity, score: number } = find({ database_specific: { severity: word } }, score);
  return [severity, number];
}

describe('osv-scanner', () => {
  it('reads every field of a group of advisories as one finding', () => {
    const content = report([vulnerable(), CLEAN]);
    assert.deepEqual(readReport('osv-scanner', content), {
      findings: [
        {
          severity: 'MEDIUM',
          score: 8.2,
          ids: ['GHSA-aaaa-bbbb-cccc', 'DEMO-2027-1', 'CVE-2027-0001'],
          url: 'https://osv.dev/vulnerability/GHSA-aaaa-bbbb-cccc',
          title: 'Pads too much',
          package: 'demo:leftpad',
          installed: ['1.0.0'],
          fix: '1.2.3',
          advice: '',
          where: ['gradle.lockfile'],
        },
      ],
      scanned: '2 packages',
      incomplete: '',
      notes: [],
    });
  });

  it('reads a clean report', () => {
    assert.deepEqual(readReport('osv-scanner', report([CLEAN]), { 'exit-code': '0' }), {
      findings: [],
      scanned: '1 package',
      incomplete: '',
      notes: [],
    });
  });

  it('refuses a clean report when no option shows how osv-scanner ended', () => {
    assertRefused(
      'osv-scanner',
      report([CLEAN]),
      'report.results is clean, or osv.dev did not answer: the part needs one of exit-code, step, job',
    );
    for (const key of ['step', 'job']) {
      assert.deepEqual(readReport('osv-scanner', report([CLEAN]), { [key]: 'scan' }).findings, []);
    }
  });

  it('does not count the packages when only the vulnerable ones are in the report', () => {
    const { scanned } = readReport('osv-scanner', report([vulnerable()]));
    assert.equal(scanned, '');
  });

  it('rates by the word of GitHub, else by the score', () => {
    assert.deepEqual(rating('CRITICAL', '8.2'), ['CRITICAL', 8.2]);
    assert.deepEqual(rating('LOW', ''), ['LOW', null]);
    assert.deepEqual(rating(null, '9.8'), ['CRITICAL', 9.8]);
    assert.deepEqual(rating('demo', '10'), ['CRITICAL', 10]);
    assert.deepEqual(rating(null, '0'), ['LOW', 0]);
    assert.deepEqual(rating(null, ''), ['UNKNOWN', null]);
  });

  it('gives the first fix above the installed version', () => {
    assert.equal(fixOf([{ introduced: '0' }, { fixed: '0.9' }, { fixed: '1.1' }]), '1.1');
    assert.equal(fixOf([{ introduced: '0' }]), null);
    assert.equal(fixOf([{ introduced: '0' }, { last_affected: '1.0.0' }]), 'unknown');
    assert.equal(fixOf([{ fixed: '0123456789abcdef' }], 'GIT'), 'unknown');
  });

  it('takes the title from the details when there is no summary', () => {
    assert.equal(find({ summary: undefined, details: '# Demo\nPads.' })['title'], 'Pads.');
    assert.equal(find({ summary: undefined })['title'], '');
  });

  it('gives one finding for an advisory of several versions and lockfiles', () => {
    const newer = vulnerable({ package: { ...PACKAGE, version: '1.1.0' } });
    const results = ['web/demo.lock', '/work/example/demo.lock'].flatMap(
      (path) => report([vulnerable(), newer], path)['results'],
    );
    const { findings } = readReport('osv-scanner', { results });
    assert.equal(findings.length, 1);
    assert.deepEqual(findings[0]?.installed, ['1.0.0', '1.1.0']);
    assert.deepEqual(findings[0]?.where, ['web/demo.lock', 'demo.lock']);
  });

  it('refuses a report that does not show a scan', () => {
    const nothing = 'has no package, so nothing shows a scan. Does osv-scanner use --all-packages?';
    const cases: readonly (readonly [unknown, string])[] = [
      ['', 'report is not JSON'],
      [{ error: 'private' }, 'report has an error of the scanner'],
      [{}, 'report has no results'],
      [{ results: {} }, 'report.results is not a list'],
      [{ results: [] }, `report.results ${nothing}`],
      [report([]), `report.results ${nothing}`],
      [{ results: [{ packages: [CLEAN] }] }, 'report.results[0] has no source'],
      [{ results: [{ source: { path: 'a' } }] }, 'report.results[0] has no packages'],
      [report([CLEAN], ''), 'report.results[0].source.path is empty'],
      [
        report([{ package: { name: '', version: '1.0.0' } }]),
        'report.results[0].packages[0].package.name is empty',
      ],
      [
        { results: [{ source: { path: 'a' }, error: 'private' }] },
        'report.results[0] has an error of the scanner',
      ],
      [
        report([{ ...CLEAN, errors: ['private'] }]),
        'report.results[0].packages[0] has an error of the scanner',
      ],
      [report([{}]), 'report.results[0].packages[0] has no package'],
      [
        report([{ package: { name: 'demo', version: '' } }]),
        'report.results[0].packages[0].package.version is empty',
      ],
    ];
    for (const [content, message] of cases) {
      assertRefused('osv-scanner', content, message);
    }
  });

  it('refuses a package whose groups and vulnerabilities do not agree', () => {
    const cases: readonly (readonly [Fields, string])[] = [
      [{ groups: undefined }, ' has no groups'],
      [{ vulnerabilities: undefined }, ' has no vulnerabilities'],
      [{ vulnerabilities: [GITHUB] }, '.groups[0].ids has an ID without a vulnerability'],
      [{ groups: [] }, '.groups does not have each vulnerability once'],
      [{ groups: [], vulnerabilities: [] }, '.groups does not have each vulnerability once'],
      [{ groups: [GROUP, GROUP] }, '.groups does not have each vulnerability once'],
      [{ groups: [{ ...GROUP, ids: [] }] }, '.groups[0].ids is empty'],
      [{ groups: [{ ...GROUP, ids: [''] }] }, '.groups[0].ids[0] is empty'],
      [{ groups: [{ ...GROUP, aliases: [''] }] }, '.groups[0].aliases[0] is empty'],
      [{ vulnerabilities: [{ id: '' }] }, '.vulnerabilities[0].id is empty'],
      [
        { groups: [{ ...GROUP, max_severity: '11' }] },
        '.groups[0].max_severity is not a CVSS score',
      ],
      [
        { groups: [{ ...GROUP, max_severity: 'private' }] },
        '.groups[0].max_severity is not a CVSS score',
      ],
      [{ groups: [{ ...GROUP, max_severity: 8.2 }] }, '.groups[0].max_severity is not text'],
    ];
    for (const [changes, message] of cases) {
      const content = report([vulnerable(changes)]);
      assertRefused('osv-scanner', content, `report.results[0].packages[0]${message}`);
    }
  });

  it('refuses a scan of another file than the lockfile option', () => {
    const message = 'report.results is not one scan of the file in the lockfile option';
    const options = { lockfile: 'gradle.lockfile', 'exit-code': '0' };
    const [result] = [report([CLEAN], '/work/example/gradle.lockfile')['results']].flat();
    assert.equal(readReport('osv-scanner', { results: [result] }, options).findings.length, 0);
    assertRefused('osv-scanner', { results: [result, result] }, message, options);
    assertRefused('osv-scanner', report([CLEAN], 'old-gradle.lockfile'), message, options);
    assertRefused('osv-scanner', report([CLEAN]), 'part.lockfile is empty', { lockfile: ' ' });
  });

  it('refuses a package of another ecosystem than the option', () => {
    const message = 'report.results has a package that is not of the ecosystem option';
    const options = { ecosystem: 'Maven', 'exit-code': '0' };
    const other = { package: { name: 'demo', version: '1.0.0' } };
    assert.equal(readReport('osv-scanner', report([CLEAN]), options).findings.length, 0);
    assertRefused('osv-scanner', report([CLEAN, other]), message, options);
    assertRefused('osv-scanner', report([CLEAN]), message, { ecosystem: 'Hex' });
  });

  it('refuses an exit code that does not agree with the report', () => {
    const message = 'part.exit-code does not agree with the report';
    const found = report([vulnerable()]);
    assert.equal(readReport('osv-scanner', found, { 'exit-code': '1' }).findings.length, 1);
    assertRefused('osv-scanner', found, message, { 'exit-code': '0' });
    assertRefused('osv-scanner', report([CLEAN]), message, { 'exit-code': '1' });
    assertRefused('osv-scanner', report([CLEAN]), message, { 'exit-code': '128' });
  });
});
