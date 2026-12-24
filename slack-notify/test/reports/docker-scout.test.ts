import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { Finding } from '#slack-notify/finding';
import { assertRefused, readReport } from '#slack-notify-test/reports/read-report';

const LINES = {
  Vulnerability: 'CVE-2027-0001',
  Severity: 'HIGH',
  Package: 'pkg:deb/debian/openssl@3.5.1-1%2Bdeb13u1?os_name=debian&os_version=13',
  'Affected range': '<3.5.1-1+deb13u2',
  'Fixed version': '3.5.1-1+deb13u2',
  'CVSS Score': '7.5',
  'CVSS Vector': 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H',
};
const RULE = {
  id: 'CVE-2027-0001',
  name: 'OsPackageVulnerability',
  shortDescription: { text: 'CVE-2027-0001' },
  helpUri: 'https://scout.docker.com/v/CVE-2027-0001?s=debian',
  help: {
    text: '### Summary\nA bug in `openssl`, see [the notes](https://example.com).\n\nMore',
    markdown: '…',
  },
  properties: { 'security-severity': '7.5' },
};

type Changes = Readonly<Record<string, string | undefined>>;

function result(changes: Changes = {}): object {
  const lines = Object.entries({ ...LINES, ...changes }).flatMap(([name, value]) =>
    value === undefined ? [] : [`${name.padEnd(15)}  :${value}  \n`],
  );
  return { ruleId: 'CVE-2027-0001', ruleIndex: 0, message: { text: lines.join('') } };
}

function run(results: readonly unknown[], rules: readonly unknown[] = [RULE]): unknown {
  const driver = { fullName: 'Docker Scout', name: 'docker scout', rules, version: '1.30.0' };
  return { tool: { driver }, results };
}

function sarif(...runs: readonly unknown[]): unknown {
  return { version: '2.1.0', $schema: 'https://json.schemastore.org/sarif-2.1.0.json', runs };
}

function report(results: readonly unknown[], rules?: readonly unknown[]): unknown {
  return sarif(run(results, rules));
}

function first(changes: Changes): Finding {
  const [finding] = readReport('docker-scout', report([result(changes)])).findings;
  return finding ?? assert.fail('there is no finding');
}

describe('docker-scout', () => {
  it('reads every field of a vulnerability', () => {
    const content = report([result()]);
    assert.deepEqual(readReport('docker-scout', content), {
      findings: [
        {
          severity: 'HIGH',
          score: 7.5,
          ids: ['CVE-2027-0001'],
          url: 'https://scout.docker.com/v/CVE-2027-0001?s=debian',
          title: 'A bug in openssl, see the notes.',
          package: 'openssl',
          installed: ['3.5.1-1+deb13u1'],
          fix: '3.5.1-1+deb13u2',
          advice: '',
          where: [],
        },
      ],
      scanned: '',
      incomplete: '',
      notes: [],
    });
  });

  it('reads a clean report', () => {
    assert.deepEqual(readReport('docker-scout', report([], [])), {
      findings: [],
      scanned: '',
      incomplete: '',
      notes: [],
    });
  });

  it('says that there is no fix yet', () => {
    assert.equal(first({ 'Fixed version': 'not fixed' }).fix, null);
    assert.equal(first({ 'Fixed version': undefined }).fix, null);
  });

  it('rates by the score when Docker Scout gives no severity', () => {
    const changes = { Severity: undefined, 'CVSS Score': '9.8' };
    assert.equal(first(changes).severity, 'CRITICAL');
    assert.equal(first(changes).score, 9.8);
    assert.equal(first({ Severity: undefined, 'CVSS Score': undefined }).severity, 'HIGH');
  });

  it('does not read the score that Docker Scout gives to each unrated vulnerability', () => {
    const rule = { ...RULE, properties: { 'security-severity': '3.1' } };
    const unrated = result({ Severity: 'UNSPECIFIED', 'CVSS Score': undefined });
    const [finding] = readReport('docker-scout', report([unrated], [rule])).findings;
    assert.equal(finding?.severity, 'UNKNOWN');
    assert.equal(finding?.score, null);
  });

  it('does not rate a vulnerability without a severity and a score', () => {
    const changes = { Severity: undefined, 'CVSS Score': undefined };
    const [finding] = readReport('docker-scout', report([result(changes)], [])).findings;
    assert.equal(finding?.severity, 'UNKNOWN');
    assert.equal(finding?.score, null);
    assert.equal(finding?.title, '');
    assert.equal(finding?.url, '');
  });

  const packages = {
    'pkg:apk/alpine/zlib@1.3-r0?os_name=alpine': ['zlib', '1.3-r0'],
    'pkg:npm/%40octo/example@1.0.0': ['@octo/example', '1.0.0'],
    'pkg:golang/example.com/demo@v1.0.0': ['example.com/demo', 'v1.0.0'],
    'pkg:pypi/demo': ['demo', undefined],
    'pkg:generic/100%25%ZZ@1': ['100%25%ZZ', '1'],
  } as const;
  for (const [purl, [name, version]] of Object.entries(packages)) {
    it(`names the package of ${purl}`, () => {
      const finding = first({ Package: purl });
      assert.equal(finding.package, name);
      assert.deepEqual(finding.installed, version === undefined ? [] : [version]);
    });
  }

  it('refuses a report of another tool or of several runs', () => {
    const other = { tool: { driver: { name: 'demo' } }, results: [] };
    const runs = 'report.runs does not have exactly one run';
    assertRefused('docker-scout', 'x', 'report is not JSON');
    assertRefused('docker-scout', {}, 'report has no version');
    assertRefused('docker-scout', { version: '2.1.0' }, 'report has no runs');
    assertRefused('docker-scout', { version: '3.0.0', runs: [] }, 'report.version is not 2.1.0');
    assertRefused('docker-scout', sarif(), runs);
    assertRefused('docker-scout', sarif(run([]), run([])), runs);
    assertRefused(
      'docker-scout',
      sarif(other),
      'report.runs[0].tool.driver.name is not docker scout',
    );
    assertRefused(
      'docker-scout',
      sarif({ tool: { driver: { name: 'docker scout' } } }),
      'report.runs[0] has no results',
    );
  });

  it('refuses a result that names no vulnerability or no package', () => {
    const [unnamed, ruleless] = [result(), [{ ...RULE, id: '' }]];
    assertRefused(
      'docker-scout',
      report([{ ...unnamed, ruleId: '' }]),
      'report.runs[0].results[0].ruleId is empty',
    );
    assertRefused(
      'docker-scout',
      report([], ruleless),
      'report.runs[0].tool.driver.rules[0].id is empty',
    );
    assertRefused(
      'docker-scout',
      report([result({ Package: undefined })]),
      'report.runs[0].results[0].message.text names no package',
    );
  });
});
