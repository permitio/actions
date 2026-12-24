import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { assertRefused, readReport } from '#slack-notify-test/reports/read-report';

type Fields = Readonly<Record<string, unknown>>;

const URL_OF_ADVISORY = 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc';
const PACKAGE = {
  id: 'Demo.Leftpad',
  requestedVersion: '1.0.0',
  resolvedVersion: '1.0.1',
  vulnerabilities: [{ severity: 'High', advisoryurl: URL_OF_ADVISORY }],
};
const WEB = '/work/example/src/Web/Web.csproj';
const CLEAN = { path: '/work/example/test/Web.Test/Web.Test.csproj' };

function report(projects: readonly Fields[], changes: Fields = {}): Fields {
  return {
    version: 1,
    parameters: '--vulnerable --include-transitive',
    sources: ['https://api.nuget.org/v3/index.json'],
    projects,
    ...changes,
  };
}

function project(...frameworks: readonly Fields[]): Fields {
  return { path: WEB, frameworks };
}

/** A project that has the package with `changes`. */
function vulnerable(changes: Fields = {}): Fields {
  return project({ framework: 'net10.0', topLevelPackages: [{ ...PACKAGE, ...changes }] });
}

function severityOf(severity: string): unknown {
  const affected = vulnerable({ vulnerabilities: [{ severity, advisoryurl: URL_OF_ADVISORY }] });
  return readReport('nuget-audit', report([affected])).findings[0]?.severity;
}

describe('nuget-audit', () => {
  it('reads every field of a vulnerability', () => {
    const content = report([vulnerable(), CLEAN]);
    assert.deepEqual(readReport('nuget-audit', content), {
      findings: [
        {
          severity: 'HIGH',
          score: null,
          ids: ['GHSA-aaaa-bbbb-cccc'],
          url: URL_OF_ADVISORY,
          title: '',
          package: 'Demo.Leftpad',
          installed: ['1.0.1'],
          advice: '',
          where: ['Web.csproj'],
        },
      ],
      scanned: '2 projects',
      incomplete: '',
      notes: [],
    });
  });

  it('reads a clean report', () => {
    const empty = project({ framework: 'net10.0', topLevelPackages: [] });
    for (const clean of [CLEAN, empty]) {
      assert.deepEqual(readReport('nuget-audit', report([clean])), {
        findings: [],
        scanned: '1 project',
        incomplete: '',
        notes: [],
      });
    }
  });

  it('gives one finding for an advisory of several frameworks and projects', () => {
    const older = { ...PACKAGE, resolvedVersion: '0.9.0' };
    const frameworks = [
      { framework: 'net10.0', topLevelPackages: [PACKAGE] },
      { framework: 'net9.0', transitivePackages: [older] },
      { framework: 'net8.0' },
    ];
    const other = { path: String.raw`src\Demo\Demo.csproj`, frameworks };
    const { findings } = readReport('nuget-audit', report([project(...frameworks), other]));
    assert.equal(findings.length, 1);
    assert.deepEqual(findings[0]?.installed, ['1.0.1', '0.9.0']);
    assert.deepEqual(findings[0]?.where, ['Web.csproj', 'src/Demo/Demo.csproj']);
  });

  it('reads each severity in any case', () => {
    const words = ['Critical', 'HIGH', 'moderate', 'Low', ''];
    assert.deepEqual(
      words.map((word) => severityOf(word)),
      ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'UNKNOWN'],
    );
  });

  it('says that NuGet had problems, without their text', () => {
    const problem = { level: 'warning', text: 'private' };
    const one = readReport('nuget-audit', report([vulnerable()], { problems: [problem] }));
    assert.equal(one.incomplete, 'NuGet reports 1 problem');
    assert.equal(one.findings.length, 1);
    const two = readReport('nuget-audit', report([CLEAN], { problems: [problem, problem] }));
    assert.equal(two.incomplete, 'NuGet reports 2 problems');
  });

  it('takes the projects option by name or path', () => {
    const content = report([vulnerable(), CLEAN]);
    for (const projects of [
      'Web.csproj Web.Test.csproj',
      'src/Web/Web.csproj, test/Web.Test/Web.Test.csproj',
      'Web.Test.csproj\nWeb.csproj\n',
    ]) {
      assert.equal(readReport('nuget-audit', content, { projects }).scanned, '2 projects');
    }
    const windows = report([{ path: String.raw`C:\work\src\Web.csproj` }]);
    const options = { projects: 'src/Web.csproj' };
    assert.equal(readReport('nuget-audit', windows, options).scanned, '1 project');
  });

  it('refuses a report without each project of the option, or with another', () => {
    const message =
      'report.projects does not have each project of the projects option once, and no other';
    for (const projects of [
      'Web.csproj',
      'Web.csproj Web.Test.csproj Demo.csproj',
      'Web.csproj Test.csproj',
      'Web.csproj Web.csproj',
      ',',
    ]) {
      assertRefused('nuget-audit', report([vulnerable(), CLEAN]), message, { projects });
    }
    const same = [{ path: 'a/Web.csproj' }, { path: 'b/Web.csproj' }];
    assertRefused('nuget-audit', report(same), message, { projects: 'Web.csproj' });
    assertRefused('nuget-audit', report(same), 'part.projects is empty', { projects: '' });
  });

  it('refuses a report that does not show a whole scan', () => {
    const cases: readonly (readonly [unknown, string])[] = [
      ['', 'report is not JSON'],
      [{ ...report([CLEAN]), error: 'private' }, 'report has an error of the scanner'],
      [report([CLEAN], { version: 2 }), 'report.version is not 1'],
      [
        report([CLEAN], { parameters: '--vulnerable' }),
        'report.parameters is not --vulnerable --include-transitive',
      ],
      [report([CLEAN], { projects: undefined }), 'report has no projects'],
      [report([]), 'report.projects is empty, so nothing was scanned'],
      [report([CLEAN, CLEAN]), 'report.projects has a project twice'],
      [report([{ path: '' }]), 'report.projects[0].path is empty'],
      [report([CLEAN], { problems: {} }), 'report.problems is not a list'],
      [report([project()]), 'report.projects[0].frameworks has no packages'],
      [
        report([project({ framework: 'net10.0' })]),
        'report.projects[0].frameworks has no packages',
      ],
      [
        report([project({ topLevelPackages: [] })]),
        'report.projects[0].frameworks[0] has no framework',
      ],
      [
        report([project({ framework: '', topLevelPackages: [] })]),
        'report.projects[0].frameworks[0].framework is empty',
      ],
    ];
    for (const [content, message] of cases) {
      assertRefused('nuget-audit', content, message);
    }
  });

  it('refuses a package that is not whole, without a word of it in the error', () => {
    const cases: readonly (readonly [Fields, string])[] = [
      [{ id: '' }, '.id is empty'],
      [{ resolvedVersion: null }, ' has no resolvedVersion'],
      [{ resolvedVersion: '' }, '.resolvedVersion is empty'],
      [{ vulnerabilities: undefined }, ' has no vulnerabilities'],
      [{ vulnerabilities: [] }, '.vulnerabilities is empty'],
      [
        { vulnerabilities: [{ severity: 'private', advisoryurl: URL_OF_ADVISORY }] },
        '.vulnerabilities[0].severity is not one of NuGet',
      ],
      [
        { vulnerabilities: [{ severity: 'High', advisoryurl: 'http://private' }] },
        '.vulnerabilities[0].advisoryurl is not an https URL',
      ],
    ];
    for (const [changes, message] of cases) {
      const place = 'report.projects[0].frameworks[0].topLevelPackages[0]';
      assertRefused('nuget-audit', report([vulnerable(changes)]), `${place}${message}`);
    }
  });
});
