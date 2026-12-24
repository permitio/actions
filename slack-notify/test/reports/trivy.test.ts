import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { assertRefused, readReport } from '#slack-notify-test/reports/read-report';

const VULNERABILITY = {
  VulnerabilityID: 'CVE-2027-0001',
  VendorIDs: ['GHSA-aaaa-bbbb-cccc', 'DSA-1234-1'],
  PkgID: 'leftpad@1.0.0',
  PkgName: 'leftpad',
  InstalledVersion: '1.0.0',
  FixedVersion: '1.0.1, 2.0.0',
  Status: 'fixed',
  SeveritySource: 'ghsa',
  PrimaryURL: 'https://avd.aquasec.com/nvd/cve-2027-0001',
  Title: 'leftpad: pads on the right',
  Description: 'A long text.',
  Severity: 'HIGH',
  CVSS: { nvd: { V3Score: 9.8 }, ghsa: { V3Score: 7.5 } },
};
const PNPM = {
  Target: 'pnpm-lock.yaml',
  Class: 'lang-pkgs',
  Type: 'pnpm',
  Packages: [
    { ID: 'leftpad@1.0.0', Name: 'leftpad', Version: '1.0.0' },
    { ID: 'typescript@7.0.2', Name: 'typescript', Version: '7.0.2', Dev: true },
  ],
};
const UV = {
  Target: 'uv.lock',
  Class: 'lang-pkgs',
  Type: 'uv',
  Packages: [{ ID: 'demo@0.1.0', Name: 'demo', Version: '0.1.0' }],
};
const DEBIAN = {
  Target: 'web:1.2 (debian 13.1)',
  Class: 'os-pkgs',
  Type: 'debian',
  Packages: [{ ID: 'zlib1g@1.3', Name: 'zlib1g', Version: '1.3' }],
};

function report(...results: readonly unknown[]): unknown {
  return { SchemaVersion: 2, ArtifactName: '.', Results: results };
}

function found(changes: Readonly<Record<string, unknown>>): unknown {
  return report({ ...PNPM, Vulnerabilities: [{ ...VULNERABILITY, ...changes }] });
}

describe('trivy', () => {
  it('reads every field of a vulnerability', () => {
    assert.deepEqual(readReport('trivy', found({})), {
      findings: [
        {
          severity: 'HIGH',
          score: 7.5,
          ids: ['CVE-2027-0001', 'GHSA-aaaa-bbbb-cccc'],
          url: 'https://avd.aquasec.com/nvd/cve-2027-0001',
          title: 'leftpad: pads on the right',
          package: 'leftpad',
          installed: ['1.0.0'],
          fix: '1.0.1, 2.0.0',
          advice: '',
          where: ['pnpm-lock.yaml'],
          development: false,
        },
      ],
      scanned: '2 packages in 1 target',
      incomplete: '',
      notes: [],
    });
  });

  it('reads a clean report of several targets', () => {
    const clean = report({ ...PNPM, Vulnerabilities: null }, UV, DEBIAN);
    assert.deepEqual(readReport('trivy', clean), {
      findings: [],
      scanned: '4 packages in 3 targets',
      incomplete: '',
      notes: [],
    });
  });

  it('gives a finding for each target that has a vulnerability', () => {
    const { findings } = readReport(
      'trivy',
      report(
        { ...PNPM, Vulnerabilities: [VULNERABILITY] },
        { ...PNPM, Target: 'docs/pnpm-lock.yaml', Vulnerabilities: [VULNERABILITY] },
      ),
    );
    assert.deepEqual(
      findings.map(({ where }) => where),
      [['pnpm-lock.yaml'], ['docs/pnpm-lock.yaml']],
    );
  });

  for (const severity of ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'UNKNOWN']) {
    it(`keeps the severity ${severity}`, () => {
      const [finding] = readReport('trivy', found({ Severity: severity })).findings;
      assert.equal(finding?.severity, severity);
    });
  }

  const scores = [
    ['the source of the severity', { nvd: { V3Score: 9.8 }, ghsa: { V3Score: 7.5 } }, 7.5],
    ['CVSS v4 of that source', { nvd: { V3Score: 9.8 }, ghsa: { V40Score: 6.1 } }, 6.1],
    ['NVD before others', { redhat: { V3Score: 5 }, nvd: { V3Score: 9.8 } }, 9.8],
    ['any other source', { ghsa: { V3Score: 0 }, redhat: { V3Score: 0.1 } }, 0.1],
    ['nothing without a score', { ghsa: { V2Score: 5 } }, null],
    ['nothing without CVSS', null, null],
  ] as const;
  for (const [name, CVSS, score] of scores) {
    it(`takes the score of ${name}`, () => {
      assert.equal(readReport('trivy', found({ CVSS })).findings[0]?.score, score);
    });
  }

  it('says that there is no fix yet', () => {
    for (const FixedVersion of [undefined, '', ' ']) {
      const [finding] = readReport('trivy', found({ FixedVersion })).findings;
      assert.equal(finding?.fix, null);
    }
  });

  it('reads a vulnerability with only the fields that are always there', () => {
    const only = { VulnerabilityID: 'CVE-2027-0002', PkgName: 'zlib1g', Severity: 'LOW' };
    const { findings } = readReport('trivy', report({ ...DEBIAN, Vulnerabilities: [only] }));
    assert.deepEqual(findings, [
      {
        severity: 'LOW',
        score: null,
        ids: ['CVE-2027-0002'],
        url: '',
        title: '',
        package: 'zlib1g',
        installed: [],
        fix: null,
        advice: '',
        where: ['web:1.2 (debian 13.1)'],
      },
    ]);
  });

  it('shows the description when there is no title', () => {
    const [finding] = readReport('trivy', found({ Title: '' })).findings;
    assert.equal(finding?.title, 'A long text.');
  });

  it('says that a package is only for development', () => {
    const changes = { PkgID: 'typescript@7.0.2', PkgName: 'typescript' };
    const [finding] = readReport('trivy', found(changes)).findings;
    assert.equal(finding?.development, true);
    const [other] = readReport('trivy', found({ PkgID: 'unknown@1.0.0' })).findings;
    assert.equal(other?.development, undefined);
  });

  it('keeps hostile text as it is, for the message to escape', () => {
    const text = '<!channel> *`x`* https://example.com';
    const [finding] = readReport('trivy', found({ Title: text, PkgName: text })).findings;
    assert.equal(finding?.title, text);
    assert.equal(finding?.package, text);
  });

  it('refuses what is not a report of Trivy that scanned something', () => {
    const nothing = 'report has no result about packages, so nothing was scanned';
    const secrets = { Target: '.env', Class: 'secret', Secrets: [{ RuleID: 'demo' }] };
    assertRefused('trivy', '{', 'report is not JSON');
    assertRefused('trivy', [], 'report is not an object');
    assertRefused('trivy', { Results: [PNPM] }, 'report has no SchemaVersion');
    assertRefused('trivy', { SchemaVersion: 3, Results: [PNPM] }, 'report.SchemaVersion is not 2');
    assertRefused('trivy', { SchemaVersion: 2 }, nothing);
    assertRefused('trivy', report(), nothing);
    assertRefused('trivy', report(secrets), nothing);
    assertRefused('trivy', { SchemaVersion: 2, Results: {} }, 'report.Results is not a list');
  });

  it('refuses a vulnerability with another shape, and does not show the value', () => {
    const place = 'report.Results[0].Vulnerabilities[0]';
    const levels = 'CRITICAL, HIGH, MEDIUM, LOW, UNKNOWN';
    assertRefused(
      'trivy',
      found({ Severity: 'high' }),
      `${place}.Severity is not one of ${levels}`,
    );
    assertRefused('trivy', found({ Severity: null }), `${place} has no Severity`);
    assertRefused('trivy', found({ FixedVersion: 2 }), `${place}.FixedVersion is not text`);
    assertRefused('trivy', found({ VulnerabilityID: '' }), `${place}.VulnerabilityID is empty`);
    assertRefused('trivy', found({ PkgName: null }), `${place} has no PkgName`);
    assertRefused('trivy', found({ PkgName: ' ' }), `${place}.PkgName is empty`);
    assertRefused('trivy', report({ ...UV, Target: '' }), 'report.Results[0].Target is empty');
  });

  it('is incomplete when nothing shows that a target was read', () => {
    const empty = { Target: 'uv.lock', Class: 'lang-pkgs', Type: 'uv' };
    assert.equal(
      readReport('trivy', report(PNPM, empty)).incomplete,
      'report.Results[1] has no packages',
    );
    const unlisted = { ...empty, Vulnerabilities: [VULNERABILITY] };
    const { incomplete, scanned } = readReport('trivy', report(unlisted));
    assert.equal(incomplete, '');
    assert.equal(scanned, '1 target');
  });

  it('says that a distribution has ended, which can look clean', () => {
    const supported = { Family: 'debian', Name: '13.1' };
    const ended = { ...supported, EOSL: true };
    const notes = [ended, supported, null].map((OS) => {
      const image = { SchemaVersion: 2, Metadata: { OS }, Results: [DEBIAN] };
      return readReport('trivy', image).notes;
    });
    assert.deepEqual(notes, [
      ['debian 13.1 is no longer supported, so Trivy can miss vulnerabilities'],
      [],
      [],
    ]);
  });

  it('is incomplete when the report has results that are not shown', () => {
    const secrets = { Target: 'demo.env', Class: 'secret', Secrets: [{ RuleID: 'demo' }] };
    const checks = { Target: 'Dockerfile', Class: 'config', Misconfigurations: [{ ID: 'DS-1' }] };
    const { incomplete } = readReport('trivy', report(PNPM, secrets, checks));
    assert.equal(incomplete, '2 of its results are secrets or misconfigurations, not shown here');
  });
});

describe('trivy targets', () => {
  const options = { targets: { 'pnpm-lock.yaml': 'pnpm', 'uv.lock': 'uv' } };

  it('accepts exactly these targets, in any order', () => {
    assert.equal(readReport('trivy', report(UV, PNPM), options).incomplete, '');
  });

  const wrong = {
    'a missing one': [[PNPM], 'uv.lock was not scanned'],
    'another one': [[PNPM, UV, DEBIAN], 'report.Results[2] is a target that was not expected'],
    'a repeated one': [[PNPM, UV, UV], 'uv.lock is there more than once'],
    'one of another type': [[PNPM, { ...UV, Type: 'pip' }], 'uv.lock was not read as uv'],
  } as const;
  for (const [name, [results, incomplete]] of Object.entries(wrong)) {
    it(`is incomplete with ${name}, and still gives the findings`, () => {
      const [first, ...others] = results;
      const result = readReport(
        'trivy',
        report({ ...first, Vulnerabilities: [VULNERABILITY] }, ...others),
        options,
      );
      assert.equal(result.incomplete, incomplete);
      assert.equal(result.findings.length, 1);
    });
  }

  it('refuses an option of another shape', () => {
    assertRefused('trivy', report(UV), 'part.targets is not an object', { targets: ['uv.lock'] });
    assertRefused('trivy', report(UV), 'part.targets.uv.lock is empty', {
      targets: { 'uv.lock': '' },
    });
  });
});

describe('trivy packages', () => {
  it('accepts targets with the packages, by name, type or class', () => {
    const packages = { 'uv.lock': ['demo'], pnpm: ['leftpad', 'typescript'], 'os-pkgs': [] };
    assert.equal(readReport('trivy', report(PNPM, UV, DEBIAN), { packages }).incomplete, '');
  });

  it('is incomplete when a target lacks one, or when there is no such target', () => {
    const packages = { pnpm: ['leftpad', 'rightpad'], 'os-pkgs': [], gobinary: ['demo'] };
    assert.equal(
      readReport('trivy', report(PNPM), { packages }).incomplete,
      'pnpm was read without its package rightpad; os-pkgs was not scanned; ' +
        'gobinary was not scanned',
    );
  });

  it('says once that a target of both options is missing', () => {
    const options = { targets: { 'uv.lock': 'uv' }, packages: { 'uv.lock': ['demo'] } };
    const { incomplete } = readReport('trivy', report({ ...UV, Target: 'old/uv.lock' }), options);
    assert.equal(
      incomplete,
      'uv.lock was not scanned; report.Results[0] is a target that was not expected',
    );
  });

  it('looks at each target of a type', () => {
    const other = { ...PNPM, Target: 'docs/pnpm-lock.yaml', Packages: UV.Packages };
    assert.equal(
      readReport('trivy', report(PNPM, other), { packages: { pnpm: ['leftpad'] } }).incomplete,
      'pnpm was read without its package leftpad',
    );
  });

  it('refuses an option of another shape', () => {
    assertRefused('trivy', report(UV), 'part.packages.uv is not a list', {
      packages: { uv: 'demo' },
    });
    assertRefused('trivy', report(UV), 'part.packages.uv[0] is empty', { packages: { uv: [''] } });
  });
});
