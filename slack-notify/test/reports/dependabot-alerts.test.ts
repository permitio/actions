import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { assertRefused, readReport } from '#slack-notify-test/reports/read-report';

const ALERT = {
  number: 7,
  state: 'open',
  dependency: {
    package: { ecosystem: 'npm', name: 'leftpad' },
    manifest_path: 'docs/pnpm-lock.yaml',
    scope: 'runtime',
  },
  security_advisory: {
    ghsa_id: 'GHSA-aaaa-bbbb-cccc',
    cve_id: 'CVE-2027-0001',
    summary: 'leftpad pads on the right',
    severity: 'low',
    identifiers: [
      { type: 'GHSA', value: 'GHSA-aaaa-bbbb-cccc' },
      { type: 'CVE', value: 'CVE-2027-0001' },
    ],
    cvss: { vector_string: null, score: 0 },
    cvss_severities: { cvss_v3: { score: 7.5 }, cvss_v4: { score: 8.7 } },
  },
  security_vulnerability: {
    severity: 'high',
    vulnerable_version_range: '< 1.0.1',
    first_patched_version: { identifier: '1.0.1' },
  },
  html_url: 'https://github.com/octo/example/security/dependabot/7',
};

type Change = Readonly<Record<string, unknown>>;

function changed(key: 'dependency' | 'security_advisory' | 'security_vulnerability', to: Change) {
  return [{ ...ALERT, [key]: { ...ALERT[key], ...to } }];
}

function score(advisory: Change): number | null | undefined {
  const alerts = changed('security_advisory', advisory);
  return readReport('dependabot-alerts', alerts).findings[0]?.score;
}

describe('dependabot-alerts', () => {
  it('reads every field of an alert', () => {
    assert.deepEqual(readReport('dependabot-alerts', [ALERT]), {
      findings: [
        {
          severity: 'HIGH',
          score: 8.7,
          ids: ['CVE-2027-0001', 'GHSA-aaaa-bbbb-cccc'],
          url: 'https://github.com/octo/example/security/dependabot/7',
          title: 'leftpad pads on the right',
          package: 'leftpad',
          installed: [],
          fix: '1.0.1',
          advice: 'vulnerable: < 1.0.1',
          where: ['docs/pnpm-lock.yaml (npm)'],
          development: false,
        },
      ],
      scanned: '1 open alert',
      incomplete: '',
      notes: [],
    });
  });

  it('reads the pages of --slurp and one list alike', () => {
    const one = readReport('dependabot-alerts', [ALERT, ALERT, ALERT]);
    const paged = readReport('dependabot-alerts', [[ALERT, ALERT], [ALERT], []]);
    assert.equal(one.findings.length, 3);
    assert.deepEqual(paged, one);
  });

  it('reads a list without alerts', () => {
    for (const none of [[], [[]]]) {
      const { findings, scanned } = readReport('dependabot-alerts', none);
      assert.deepEqual(findings, []);
      assert.equal(scanned, '0 open alerts');
    }
  });

  it('counts the alerts that are not open and does not list them', () => {
    const closed = ['dismissed', 'auto_dismissed', 'fixed'].map((state) => ({ ...ALERT, state }));
    const { findings, scanned } = readReport('dependabot-alerts', [ALERT, ...closed]);
    assert.equal(findings.length, 1);
    assert.equal(scanned, '1 open alert, 3 closed');
  });

  const severities = {
    critical: 'CRITICAL',
    high: 'HIGH',
    medium: 'MEDIUM',
    low: 'LOW',
  } as const;
  for (const [severity, expected] of Object.entries(severities)) {
    it(`reads the severity ${severity}`, () => {
      const report = changed('security_vulnerability', { severity });
      assert.equal(readReport('dependabot-alerts', report).findings[0]?.severity, expected);
    });
  }

  it('takes the severity of the advisory when the vulnerability has none', () => {
    const report = changed('security_vulnerability', { severity: null });
    assert.equal(readReport('dependabot-alerts', report).findings[0]?.severity, 'LOW');
  });

  it('gives an alert without a severity as one that nobody rated', () => {
    const alert = {
      ...ALERT,
      security_advisory: { ...ALERT.security_advisory, severity: null },
      security_vulnerability: { ...ALERT.security_vulnerability, severity: null },
    };
    const [finding] = readReport('dependabot-alerts', [alert]).findings;
    assert.equal(finding?.severity, 'UNKNOWN');
  });

  it('lists an alert with a severity that is not known as one that alerts', () => {
    const report = [...changed('security_vulnerability', { severity: 'secret-value' }), ALERT];
    const { findings } = readReport('dependabot-alerts', report);
    assert.deepEqual(
      findings.map(({ severity, level }) => [severity, level]),
      [
        ['UNKNOWN', 'alert'],
        ['HIGH', undefined],
      ],
    );
    assert.equal(JSON.stringify(findings).includes('secret-value'), false);
  });

  it('takes the first score above 0: CVSS v4, v3, then the older field', () => {
    assert.equal(score({ cvss_severities: { cvss_v3: { score: 7.5 }, cvss_v4: null } }), 7.5);
    assert.equal(score({ cvss_severities: null, cvss: { score: 0.1 } }), 0.1);
    assert.equal(score({ cvss_severities: null, cvss: null }), null);
  });

  it('reads an alert without a CVE, a fix or a manifest, of a development dependency', () => {
    const alert = {
      ...ALERT,
      dependency: {
        package: { ecosystem: 'pip', name: 'demo' },
        manifest_path: 'uv.lock',
        scope: 'development',
      },
      security_advisory: { ghsa_id: 'GHSA-aaaa-bbbb-cccc', cve_id: null, summary: '' },
      security_vulnerability: { severity: 'low', first_patched_version: null },
    };
    const [finding] = readReport('dependabot-alerts', [alert]).findings;
    assert.deepEqual(finding?.ids, ['GHSA-aaaa-bbbb-cccc']);
    assert.equal(finding.fix, null);
    assert.equal(finding.advice, '');
    assert.equal(finding.development, true);
    assert.deepEqual(finding.where, ['uv.lock (pip)']);
  });

  it('does not guess for what a dependency without a scope is', () => {
    const report = changed('dependency', { scope: null });
    assert.equal(readReport('dependabot-alerts', report).findings[0]?.development, undefined);
  });

  it('reads an alert without the path of a manifest', () => {
    const report = changed('dependency', { manifest_path: null });
    assert.deepEqual(readReport('dependabot-alerts', report).findings[0]?.where, ['(npm)']);
  });

  const blank = {
    'dependency.package.name': changed('dependency', { package: { ecosystem: 'npm', name: '' } }),
    'dependency.package.ecosystem': changed('dependency', {
      package: { ecosystem: '', name: 'leftpad' },
    }),
    'security_advisory.cve_id': changed('security_advisory', { cve_id: '' }),
    'security_advisory.identifiers[0].value': changed('security_advisory', {
      identifiers: [{ value: '' }],
    }),
    'security_vulnerability.first_patched_version.identifier': changed('security_vulnerability', {
      first_patched_version: { identifier: '' },
    }),
    html_url: [{ ...ALERT, html_url: '' }],
  };
  for (const [place, report] of Object.entries(blank)) {
    it(`refuses a blank ${place}`, () => {
      assertRefused('dependabot-alerts', report, `report[0].${place} is empty`);
    });
  }

  it('refuses an answer of GitHub that is an error', () => {
    const error = { message: 'Resource not accessible by integration', status: '403' };
    assertRefused('dependabot-alerts', '', 'report is not JSON');
    assertRefused('dependabot-alerts', '[]\n[]', 'report is not JSON');
    assertRefused('dependabot-alerts', error, 'report is not a list');
    assertRefused('dependabot-alerts', [error], 'report[0] has no state');
    assertRefused('dependabot-alerts', [[ALERT], error], 'report[1] is not a list');
  });

  it('refuses an alert with another shape, and does not show the value', () => {
    assertRefused(
      'dependabot-alerts',
      [{ ...ALERT, state: 'secret-value' }],
      'report[0].state is not one of open, dismissed, auto_dismissed, fixed',
    );
    assertRefused(
      'dependabot-alerts',
      changed('security_advisory', { ghsa_id: null }),
      'report[0].security_advisory has no ghsa_id',
    );
    assertRefused(
      'dependabot-alerts',
      [[{ ...ALERT, html_url: null }]],
      'report[0][0] has no html_url',
    );
  });
});
