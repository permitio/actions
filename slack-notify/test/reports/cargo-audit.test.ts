import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { assertRefused, readReport } from '#slack-notify-test/reports/read-report';

const ADVISORY = {
  id: 'RUSTSEC-2027-0001',
  package: 'leftpad',
  title: 'Pads on the right',
  aliases: ['CVE-2027-0001', 'GHSA-aaaa-bbbb-cccc'],
  cvss: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H',
  informational: null,
};
const VULNERABILITY = {
  advisory: ADVISORY,
  versions: { patched: ['>=1.0.1, <2.0.0', '>=2.0.1'], unaffected: [] },
  affected: null,
  package: { name: 'leftpad', version: '1.0.0' },
};
const UNMAINTAINED = {
  kind: 'unmaintained',
  package: { name: 'oldpad', version: '0.1.0' },
  advisory: { ...ADVISORY, id: 'RUSTSEC-2027-0002', title: 'oldpad has no maintainer', cvss: null },
  versions: { patched: [], unaffected: [] },
};
const YANKED = {
  kind: 'yanked',
  package: { name: 'gonepad', version: '0.2.0' },
  advisory: null,
  versions: null,
};

function report(
  list: readonly unknown[],
  changes: Readonly<Record<string, unknown>> = {},
): unknown {
  return {
    database: { 'advisory-count': 900 },
    lockfile: { 'dependency-count': 120 },
    settings: { ignore: [] },
    vulnerabilities: { found: list.length > 0, count: list.length, list },
    warnings: {},
    ...changes,
  };
}

function found(advisory: Readonly<Record<string, unknown>>): unknown {
  return report([{ ...VULNERABILITY, advisory: { ...ADVISORY, ...advisory } }]);
}

function rating(cvss: string | null): unknown {
  const [finding] = readReport('cargo-audit', found({ cvss })).findings;
  return [finding?.severity, finding?.score];
}

function scanned(ignore: readonly string[]): string {
  return readReport('cargo-audit', report([], { settings: { ignore } })).scanned;
}

describe('cargo-audit', () => {
  it('reads every field of a vulnerability', () => {
    assert.deepEqual(readReport('cargo-audit', report([VULNERABILITY])), {
      findings: [
        {
          severity: 'CRITICAL',
          score: 9.8,
          ids: ['RUSTSEC-2027-0001', 'CVE-2027-0001', 'GHSA-aaaa-bbbb-cccc'],
          url: 'https://rustsec.org/advisories/RUSTSEC-2027-0001',
          title: 'Pads on the right',
          package: 'leftpad',
          installed: ['1.0.0'],
          fix: '1.0.1',
          advice: '',
          where: [],
        },
      ],
      scanned: '120 crates',
      incomplete: '',
      notes: [],
    });
  });

  it('reads a clean report', () => {
    assert.deepEqual(readReport('cargo-audit', report([])), {
      findings: [],
      scanned: '120 crates',
      incomplete: '',
      notes: [],
    });
  });

  it('gives the fix that is next to the installed version', () => {
    const newer = { ...VULNERABILITY, package: { name: 'leftpad', version: '2.0.0' } };
    assert.equal(readReport('cargo-audit', report([newer])).findings[0]?.fix, '2.0.1');
  });

  it('says that there is no fix yet', () => {
    const unfixed = { ...VULNERABILITY, versions: { patched: [] } };
    assert.equal(readReport('cargo-audit', report([unfixed])).findings[0]?.fix, null);
  });

  it('rates by CVSS v4, and does not rate without a vector that it knows', () => {
    const v4 = 'CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:N/VI:N/VA:H/SC:N/SI:N/SA:N';
    assert.deepEqual(rating(v4), ['HIGH', 8.7]);
    assert.deepEqual(rating(null), ['UNKNOWN', null]);
    assert.deepEqual(rating('CVSS:9.9/demo'), ['UNKNOWN', null]);
  });

  it('gives its warnings as findings', () => {
    const warnings = { unmaintained: [UNMAINTAINED], yanked: [YANKED] };
    assert.deepEqual(readReport('cargo-audit', report([], { warnings })).findings, [
      {
        severity: 'UNKNOWN',
        score: null,
        ids: ['RUSTSEC-2027-0002', 'CVE-2027-0001', 'GHSA-aaaa-bbbb-cccc'],
        url: 'https://rustsec.org/advisories/RUSTSEC-2027-0002',
        title: 'oldpad has no maintainer',
        package: 'oldpad',
        installed: ['0.1.0'],
        fix: null,
        advice: 'cargo audit warning: unmaintained',
        where: [],
      },
      {
        severity: 'UNKNOWN',
        score: null,
        ids: [],
        url: '',
        title: 'yanked version',
        package: 'gonepad',
        installed: ['0.2.0'],
        advice: 'cargo audit warning: yanked',
        where: [],
      },
    ]);
  });

  it('says how many advisories the settings ignore', () => {
    assert.equal(
      scanned(['RUSTSEC-2027-0009']),
      '120 crates, without 1 advisory that its settings ignore',
    );
    assert.equal(
      scanned(['RUSTSEC-2027-0008', 'RUSTSEC-2027-0009']),
      '120 crates, without 2 advisories that its settings ignore',
    );
  });

  it('refuses a report that does not show a whole scan', () => {
    const lockfile = { 'dependency-count': 0 };
    const vulnerabilities = { found: true, count: 2, list: [VULNERABILITY] };
    assertRefused('cargo-audit', '', 'report is not JSON');
    assertRefused('cargo-audit', { version: '2.1.0', runs: [] }, 'report has no lockfile');
    assertRefused(
      'cargo-audit',
      report([], { lockfile }),
      'report.lockfile.dependency-count is 0, so nothing was scanned',
    );
    assertRefused(
      'cargo-audit',
      report([], { vulnerabilities }),
      'report.vulnerabilities has another count than its list',
    );
    assertRefused(
      'cargo-audit',
      report([], { vulnerabilities: { found: false, count: 0 } }),
      'report.vulnerabilities has no list',
    );
  });

  it('refuses a vulnerability with another shape', () => {
    const place = 'report.vulnerabilities.list[0]';
    assertRefused('cargo-audit', report([{}]), `${place} has no versions`);
    assertRefused('cargo-audit', found({ id: null }), `${place}.advisory has no id`);
    assertRefused(
      'cargo-audit',
      report([{ ...VULNERABILITY, package: { name: 'leftpad' } }]),
      `${place}.package has no version`,
    );
    assertRefused(
      'cargo-audit',
      report([{ ...VULNERABILITY, package: { name: '', version: '1.0.0' } }]),
      `${place}.package.name is empty`,
    );
    assertRefused(
      'cargo-audit',
      report([{ ...VULNERABILITY, package: { name: 'leftpad', version: '' } }]),
      `${place}.package.version is empty`,
    );
    assertRefused(
      'cargo-audit',
      report([{ ...VULNERABILITY, versions: { patched: [''] } }]),
      `${place}.versions.patched[0] is empty`,
    );
    assertRefused('cargo-audit', found({ id: '' }), `${place}.advisory.id is empty`);
    assertRefused('cargo-audit', found({ aliases: [''] }), `${place}.advisory.aliases[0] is empty`);
  });
});
