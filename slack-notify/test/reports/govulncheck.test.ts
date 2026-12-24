import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { assertRefused, readReport } from '#slack-notify-test/reports/read-report';

const CONFIG = {
  config: {
    protocol_version: 'v1.0.0',
    scanner_name: 'govulncheck',
    scanner_version: 'v1.3.0',
    scan_level: 'symbol',
    scan_mode: 'source',
  },
};
const PROGRESS = { progress: { message: 'Scanning your code {and} "more"…' } };
const SBOM = {
  SBOM: {
    go_version: 'go1.27.1',
    modules: [{ path: 'example.com/demo' }, { path: 'stdlib', version: 'v1.27.1' }],
    roots: ['example.com/demo/cmd/web'],
  },
};
const ENTRY = {
  osv: { id: 'GO-2027-0001', summary: 'Endless loop in example.com/pad', aliases: ['CVE-2027-1'] },
};
const FRAME = { module: 'example.com/pad', version: 'v1.0.0' };
const REQUIRED = { finding: { osv: 'GO-2027-0001', fixed_version: 'v1.0.1', trace: [FRAME] } };
const IMPORTED = {
  finding: {
    osv: 'GO-2027-0001',
    fixed_version: 'v1.0.1',
    trace: [{ ...FRAME, package: 'example.com/pad/left' }],
  },
};

function calledFrom(line: number): unknown {
  return {
    finding: {
      osv: 'GO-2027-0001',
      fixed_version: 'v1.0.1',
      trace: [
        { ...FRAME, package: 'example.com/pad/left', function: 'Pad' },
        {
          module: 'example.com/demo',
          package: 'example.com/demo/cmd/web',
          function: 'main',
          position: { filename: 'cmd/web/main.go', offset: 10, line, column: 2 },
        },
      ],
    },
  };
}

/** The objects one after the other, as Go writes them. */
function stream(...messages: readonly unknown[]): string {
  return messages.map((message) => `${JSON.stringify(message, null, 2)}\n`).join('');
}

describe('govulncheck', () => {
  it('reads a called vulnerability, which it writes for each use, as one finding', () => {
    const report = stream(
      CONFIG,
      PROGRESS,
      SBOM,
      ENTRY,
      REQUIRED,
      IMPORTED,
      calledFrom(12),
      calledFrom(40),
      calledFrom(12),
    );
    assert.deepEqual(readReport('govulncheck', report), {
      findings: [
        {
          severity: 'UNKNOWN',
          score: null,
          ids: ['GO-2027-0001', 'CVE-2027-1'],
          url: 'https://pkg.go.dev/vuln/GO-2027-0001',
          title: 'Endless loop in example.com/pad',
          package: 'example.com/pad',
          installed: ['v1.0.0'],
          fix: 'v1.0.1',
          advice: 'the vulnerable code is called',
          where: ['cmd/web/main.go:12', 'cmd/web/main.go:40'],
          called: true,
        },
      ],
      scanned: '2 modules',
      incomplete: '',
      notes: [],
    });
  });

  it('says that a vulnerability is only imported or only required', () => {
    const imported = readReport('govulncheck', stream(CONFIG, SBOM, ENTRY, REQUIRED, IMPORTED));
    assert.deepEqual(
      imported.findings.map(({ advice, called, where }) => [advice, called, where]),
      [['the vulnerable package is imported, its vulnerable code is not called', false, []]],
    );
    const required = readReport('govulncheck', stream(CONFIG, SBOM, ENTRY, REQUIRED));
    assert.deepEqual(
      required.findings.map(({ advice, called }) => [advice, called]),
      [['the module is required, its vulnerable package is not imported', false]],
    );
  });

  it('reads a call in a binary, which has no place', () => {
    const trace = [{ ...FRAME, package: 'example.com/pad/left', function: 'Pad' }];
    const { findings } = readReport(
      'govulncheck',
      stream(CONFIG, SBOM, ENTRY, { finding: { osv: 'GO-2027-0001', trace } }),
    );
    assert.equal(findings[0]?.advice, 'the vulnerable code is called');
    assert.deepEqual(findings[0].where, []);
    assert.equal(findings[0].fix, null);
  });

  it('keeps the same vulnerability in two modules apart', () => {
    const other = {
      finding: {
        osv: 'GO-2027-0001',
        trace: [{ module: 'example.com/pad/v2', version: 'v2.0.0' }],
      },
    };
    const { findings } = readReport('govulncheck', stream(CONFIG, SBOM, ENTRY, REQUIRED, other));
    assert.deepEqual(
      findings.map((finding) => finding.package),
      ['example.com/pad', 'example.com/pad/v2'],
    );
  });

  it('reads a clean stream with entries that do not apply, also with one object per line', () => {
    const messages = [CONFIG, SBOM, ENTRY];
    const lines = messages.map((message) => JSON.stringify(message)).join('\n');
    for (const report of [stream(...messages), lines]) {
      assert.deepEqual(readReport('govulncheck', report, { step: 'scan' }), {
        findings: [],
        scanned: '2 modules',
        incomplete: '',
        notes: [],
      });
    }
  });

  it('reads a scan of modules, which has no root', () => {
    const config = { config: { ...CONFIG.config, scan_level: 'module' } };
    const sbom = { SBOM: { modules: SBOM.SBOM.modules } };
    const report = stream(config, sbom, ENTRY);
    assert.equal(readReport('govulncheck', report, { job: 'scan' }).scanned, '2 modules');
  });

  it('refuses a clean stream when nothing shows that govulncheck finished', () => {
    assertRefused(
      'govulncheck',
      stream(CONFIG, SBOM, ENTRY),
      'report is clean, or govulncheck did not finish: the part needs one of step, job',
    );
  });

  it('refuses a stream without an entry of the database, as one without a network is', () => {
    const fetching = { progress: { message: 'Fetching vulnerabilities from the database...' } };
    assertRefused(
      'govulncheck',
      stream(CONFIG, SBOM, fetching),
      'report has no entry of the vulnerability database, so nothing was compared',
    );
  });

  it('refuses another version of the protocol', () => {
    const config = { config: { ...CONFIG.config, protocol_version: 'v2.0.0' } };
    const place = 'report[0].config.protocol_version';
    assertRefused('govulncheck', stream(config, SBOM, ENTRY), `${place} is not v1`);
  });

  it('refuses a stream that does not show a scan', () => {
    const empty = 'report[1].SBOM is empty, so nothing was scanned';
    const wrapper = { config: { ...CONFIG.config, scanner_name: 'demo' } };
    assertRefused('govulncheck', '\n', 'report has no config');
    assertRefused('govulncheck', stream(SBOM), 'report has no config');
    assertRefused('govulncheck', stream(CONFIG), 'report has no SBOM, so nothing was scanned');
    assertRefused(
      'govulncheck',
      stream(wrapper, SBOM),
      'report[0].config.scanner_name is not govulncheck',
    );
    assertRefused(
      'govulncheck',
      stream(CONFIG, { SBOM: { modules: [], roots: ['example.com/demo'] } }),
      empty,
    );
    assertRefused('govulncheck', stream(CONFIG, { SBOM: { ...SBOM.SBOM, roots: [] } }), empty);
  });

  it('reads a module without a version', () => {
    const finding = { osv: 'GO-2027-0001', trace: [{ module: 'example.com/pad' }] };
    const { findings } = readReport('govulncheck', stream(CONFIG, SBOM, ENTRY, { finding }));
    assert.deepEqual(findings[0]?.installed, []);
  });

  it('refuses a stream that was cut, and a finding without a trace', () => {
    const report = stream(CONFIG, SBOM, REQUIRED);
    assertRefused('govulncheck', report.slice(0, -10), 'report[2] is not JSON');
    assertRefused('govulncheck', 'exit status 1', 'report[0] is not JSON');
    assertRefused(
      'govulncheck',
      stream(CONFIG, SBOM, ENTRY, { finding: { osv: 'GO-2027-0001', trace: [] } }),
      'report[3].finding.trace is empty',
    );
  });

  const blank = {
    'finding.osv': { finding: { osv: '', trace: [FRAME] } },
    'finding.trace[0].module': { finding: { osv: 'GO-2027-0001', trace: [{ module: '' }] } },
    'finding.fixed_version': { finding: { osv: 'GO-1', fixed_version: '', trace: [FRAME] } },
    'osv.id': { osv: { id: '' } },
  };
  for (const [place, message] of Object.entries(blank)) {
    it(`refuses a blank ${place}`, () => {
      const report = stream(CONFIG, SBOM, message, ENTRY);
      assertRefused('govulncheck', report, `report[2].${place} is empty`);
    });
  }

  it('refuses a blank alias', () => {
    const entry = { osv: { id: 'GO-2027-0001', aliases: [''] } };
    const report = stream(CONFIG, SBOM, entry, REQUIRED);
    assertRefused('govulncheck', report, 'report[2].osv.aliases[0] is empty');
  });
});
