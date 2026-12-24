import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { assertRefused, readReport } from '#slack-notify-test/reports/read-report';

type Fields = Readonly<Record<string, unknown>>;

const NONE = { info: 0, low: 0, moderate: 0, high: 0, critical: 0 };
const ADVISORY = {
  id: 1_090_001,
  github_advisory_id: 'GHSA-aaaa-bbbb-cccc',
  cves: ['CVE-2027-0001'],
  url: 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc',
  title: 'Pads *too* much <!channel>',
  severity: 'high',
  cvss: { score: 7.5, vectorString: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H' },
  module_name: '@demo/leftpad',
  vulnerable_versions: '<1.2.3',
  patched_versions: '>=1.2.3',
  findings: [{ version: '1.0.0', paths: ['.>@demo/leftpad'] }],
};

function report(advisories: readonly Fields[], counts: Fields = {}, dependencies = 1862): Fields {
  return {
    advisories: Object.fromEntries(advisories.map((advisory, index) => [index, advisory])),
    metadata: { vulnerabilities: { ...NONE, ...counts }, totalDependencies: dependencies },
  };
}

/** The finding of the advisory with `changes`, which has to be of the severity high. */
function find(changes: Fields): Fields {
  const [finding] = readReport(
    'pnpm-audit',
    report([{ ...ADVISORY, ...changes }], { high: 1 }),
  ).findings;
  return { ...finding };
}

function fixOf(changes: Fields): Fields {
  const { fix, advice } = find(changes);
  return { fix, advice };
}

describe('pnpm-audit', () => {
  it('reads every field of an advisory', () => {
    assert.deepEqual(readReport('pnpm-audit', report([ADVISORY], { high: 1 })), {
      findings: [
        {
          severity: 'HIGH',
          score: 7.5,
          ids: ['GHSA-aaaa-bbbb-cccc', 'CVE-2027-0001'],
          url: 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc',
          title: 'Pads *too* much <!channel>',
          package: '@demo/leftpad',
          installed: ['1.0.0'],
          fix: '1.2.3',
          advice: '',
          where: [],
        },
      ],
      scanned: '1862 packages',
      incomplete: '',
      notes: [],
    });
  });

  it('reads a clean report', () => {
    assert.deepEqual(readReport('pnpm-audit', report([], {}, 1)), {
      findings: [],
      scanned: '1 package',
      incomplete: '',
      notes: [],
    });
  });

  it('reads each severity of the registry', () => {
    const severities = ['critical', 'high', 'moderate', 'low', 'info'];
    const advisories = severities.map((severity) => ({
      ...ADVISORY,
      severity,
      module_name: severity,
    }));
    const counts = { critical: 1, high: 1, moderate: 1, low: 1, info: 1 };
    const { findings } = readReport('pnpm-audit', report(advisories, counts));
    assert.deepEqual(
      findings.map(({ severity }) => severity),
      ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'LOW'],
    );
  });

  it('gives one finding for an advisory of several versions', () => {
    const other = {
      ...ADVISORY,
      findings: [{ version: '2.0.0' }, { version: '2.0.0' }, { version: '1.0.0' }],
      patched_versions: '>=2.0.1',
    };
    const { findings } = readReport('pnpm-audit', report([ADVISORY, other], { high: 4 }));
    assert.equal(findings.length, 1);
    assert.deepEqual(findings[0]?.installed, ['1.0.0', '2.0.0']);
    assert.equal(findings[0]?.fix, '1.2.3, 2.0.1');
  });

  it('takes the ID from the URL or the number when there is no GHSA ID', () => {
    const url = 'https://example.com/advisories/demo';
    assert.deepEqual(find({ url })['ids'], ['GHSA-aaaa-bbbb-cccc', 'CVE-2027-0001']);
    const without = { github_advisory_id: null, cves: [] };
    assert.deepEqual(find(without)['ids'], ['GHSA-aaaa-bbbb-cccc']);
    assert.deepEqual(find({ ...without, url: '' })['ids'], ['1090001']);
    assert.deepEqual(find({ ...without, url: '', id: 'DEMO-1' })['ids'], ['DEMO-1']);
  });

  it('rates by the vector when the score is missing', () => {
    const { vectorString } = ADVISORY.cvss;
    assert.equal(find({ cvss: { score: 6.1, vectorString } })['score'], 6.1);
    assert.equal(find({ cvss: { score: 0, vectorString } })['score'], 7.5);
    assert.equal(find({ cvss: { score: 0, vectorString: null } })['score'], null);
  });

  it('says that there is no fix yet', () => {
    const none = { fix: null, advice: '' };
    assert.deepEqual(fixOf({ patched_versions: '<0.0.0' }), none);
    assert.deepEqual(fixOf({ patched_versions_unpublished: true }), none);
  });

  it('takes the fix from the vulnerable versions when pnpm does not know it', () => {
    const unknown = { patched_versions: null };
    assert.deepEqual(fixOf(unknown), { fix: '1.2.3', advice: '' });
    assert.deepEqual(fixOf({ ...unknown, vulnerable_versions: '<=1.2.3' }), {
      fix: undefined,
      advice: 'Affected versions: <=1.2.3',
    });
  });

  it('is incomplete when pnpm counts a level that it does not describe', () => {
    const { findings, incomplete } = readReport(
      'pnpm-audit',
      report([ADVISORY], { critical: 2, high: 1, low: 1 }),
    );
    assert.equal(findings.length, 1);
    assert.equal(
      incomplete,
      'pnpm counts 2 critical, 1 low that the report leaves out, by its settings or audit level',
    );
  });

  it('refuses a report that does not show a whole scan', () => {
    const cases: readonly (readonly [unknown, string])[] = [
      ['', 'report is not JSON'],
      [[], 'report is not an object'],
      [
        { error: { code: 'ERR_PNPM_AUDIT_BAD_RESPONSE', message: 'private' } },
        'report has an error of the scanner',
      ],
      [{ ...report([]), errors: ['private'] }, 'report has an error of the scanner'],
      [{ advisories: {} }, 'report has no metadata'],
      [{ metadata: report([])['metadata'] }, 'report has no advisories'],
      [{ ...report([]), advisories: [] }, 'report.advisories is not an object'],
      [report([], {}, 0), 'report.metadata.totalDependencies is 0, so nothing was scanned'],
      [
        report([], { high: '1' }),
        'report.metadata.vulnerabilities.high is not a whole number from 0',
      ],
      [
        report([ADVISORY]),
        'report.metadata.vulnerabilities.high does not agree with the advisories',
      ],
    ];
    for (const [content, message] of cases) {
      assertRefused('pnpm-audit', content, message);
    }
  });

  it('refuses an advisory that is not whole, without a word of it in the error', () => {
    const cases: readonly (readonly [Fields, string])[] = [
      [{ severity: 'private' }, '.severity is not one of critical, high, moderate, low, info'],
      [{ module_name: ' ' }, '.module_name is empty'],
      [{ findings: [] }, '.findings is empty'],
      [{ findings: [{ paths: [] }] }, '.findings[0] has no version'],
      [{ findings: [{ version: '' }] }, '.findings[0].version is empty'],
      [{ github_advisory_id: '', cves: [], url: '', id: null }, ' has no ID'],
    ];
    for (const [changes, message] of cases) {
      const content = report([{ ...ADVISORY, ...changes }], { high: 1 });
      assertRefused('pnpm-audit', content, `report.advisories[0]${message}`);
    }
  });

  it('refuses an exit code that does not agree with the report', () => {
    const found = report([ADVISORY], { high: 1 });
    const message = 'part.exit-code does not agree with the report';
    assert.equal(readReport('pnpm-audit', found, { 'exit-code': '1' }).findings.length, 1);
    assert.equal(readReport('pnpm-audit', report([]), { 'exit-code': '0' }).findings.length, 0);
    assertRefused('pnpm-audit', found, message, { 'exit-code': '0' });
    assertRefused('pnpm-audit', found, message, { 'exit-code': '2' });
    assertRefused('pnpm-audit', report([]), message, { 'exit-code': '1' });
    assertRefused('pnpm-audit', report([]), 'part.exit-code is empty', { 'exit-code': '' });
  });
});
