// `dotnet package list --vulnerable --include-transitive --format json`:
// https://learn.microsoft.com/dotnet/core/tools/dotnet-package-list
import { lastSegment, onePerAdvisory, parseReport, placeOf } from '#slack-notify/advisories';
import type { Finding, Report, ReportFormat, Severity } from '#slack-notify/finding';
import { expectation } from '#slack-notify/report-options';
import { parseHttps } from '#slack-notify/run';
import type { Scope } from '#slack-notify/scope';
import type { Shape } from '#slack-notify/shape';
import { plural } from '#slack-notify/text';

const PARAMETERS = '--vulnerable --include-transitive';
const PACKAGE_LISTS = ['topLevelPackages', 'transitivePackages'] as const;

/** In lower case. NuGet writes an empty text for a severity that it does not know. */
const SEVERITY: ReadonlyMap<string, Severity> = new Map([
  ['critical', 'CRITICAL'],
  ['high', 'HIGH'],
  ['moderate', 'MEDIUM'],
  ['low', 'LOW'],
  ['', 'UNKNOWN'],
]);

function readVulnerability(
  vulnerability: Shape,
): Pick<Finding, 'severity' | 'score' | 'ids' | 'url' | 'title' | 'advice'> {
  const severity = vulnerability.at('severity');
  const link = vulnerability.at('advisoryurl');
  const url = link.filled();
  if (parseHttps(url) === null) {
    link.fail('is not an https URL');
  }
  return {
    severity: SEVERITY.get(severity.text().toLowerCase()) ?? severity.fail('is not one of NuGet'),
    score: null,
    ids: [lastSegment(url) || url],
    url,
    title: '',
    advice: '',
  };
}

function readPackage(found: Shape, where: string): readonly Finding[] {
  const name = found.at('id').filled();
  const version = found.at('resolvedVersion').filled();
  const vulnerabilities = found.at('vulnerabilities');
  const findings = vulnerabilities.items().map((vulnerability) => ({
    ...readVulnerability(vulnerability),
    package: name,
    installed: [version],
    where: [where],
  }));
  return findings.length === 0 ? vulnerabilities.fail('is empty') : findings;
}

/** NuGet leaves out `frameworks` for a clean project, and the lists of a clean framework. */
function readProject(project: Shape, scope: Scope): readonly Finding[] {
  const frameworks = project.maybe('frameworks');
  if (frameworks === null) {
    return [];
  }
  const lists = frameworks.items().flatMap((framework) => {
    framework.at('framework').filled();
    return PACKAGE_LISTS.flatMap((key) => framework.maybe(key) ?? []);
  });
  if (lists.length === 0) {
    frameworks.fail('has no packages');
  }
  const where = placeOf(project.at('path').filled(), scope);
  return lists.flatMap((list) => list.items()).flatMap((found) => readPackage(found, where));
}

/** The `projects` option: the project files, by name or path, with spaces or commas between. */
function checkProjects(projects: Shape, paths: readonly string[], expected: string): void {
  const names = expected.split(/[\s,]+/u).filter(Boolean);
  const matches = names.map((name) => paths.filter((path) => `/${path}`.endsWith(`/${name}`)));
  if (matches.some(({ length }) => length !== 1) || new Set(matches.flat()).size < paths.length) {
    projects.fail('does not have each project of the projects option once, and no other');
  }
}

function read(content: string, part: Shape, scope: Scope): Report {
  const report = parseReport(content);
  if (report.at('version').value !== 1) {
    report.at('version').fail('is not 1');
  }
  if (report.at('parameters').value !== PARAMETERS) {
    report.at('parameters').fail(`is not ${PARAMETERS}`);
  }
  const projects = report.at('projects');
  const paths = projects
    .items()
    .map((project) => project.at('path').filled().replaceAll('\\', '/'));
  if (paths.length === 0) {
    projects.fail('is empty, so nothing was scanned');
  }
  if (new Set(paths).size < paths.length) {
    projects.fail('has a project twice');
  }
  const expected = expectation(part, scope, 'projects');
  if (expected !== null) {
    checkProjects(projects, paths, expected);
  }
  const problems = report.maybe('problems')?.items().length ?? 0;
  const findings = projects.items().flatMap((project) => readProject(project, scope));
  return {
    findings: onePerAdvisory(findings),
    scanned: plural(paths.length, 'project', 'projects'),
    incomplete: problems === 0 ? '' : `NuGet reports ${plural(problems, 'problem', 'problems')}`,
    notes: [],
  };
}

export const nugetAudit: ReportFormat = { keys: ['projects'], read };
