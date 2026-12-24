// `osv-scanner scan --all-packages --format json`: https://google.github.io/osv-scanner/output/
// Without --all-packages a clean report is empty, as one of a scan that found no lockfile is.
import {
  firstLine,
  onePerAdvisory,
  osvUrl,
  parseReport,
  placeOf,
  refuseError,
} from '#slack-notify/advisories';
import { rated } from '#slack-notify/cvss';
import {
  type Finding,
  type Report,
  type ReportFormat,
  type Severity,
  worst,
} from '#slack-notify/finding';
import { checkExitCode, expectation } from '#slack-notify/report-options';
import type { Scope } from '#slack-notify/scope';
import type { Shape } from '#slack-notify/shape';
import { plural } from '#slack-notify/text';
import { above } from '#slack-notify/versions';

const SCORE = /^\d{1,2}(?:\.\d+)?$/u;

/** The words of the GitHub Advisory Database. */
const SEVERITY: ReadonlyMap<unknown, Severity> = new Map([
  ['CRITICAL', 'CRITICAL'],
  ['HIGH', 'HIGH'],
  ['MODERATE', 'MEDIUM'],
  ['MEDIUM', 'MEDIUM'],
  ['LOW', 'LOW'],
]);

interface Package {
  readonly name: string;
  readonly version: string;
  readonly entry: Shape;
  /** The lockfile or the SBOM that has it. */
  readonly where: string;
}

/** GitHub's word goes before the score. A score of 0 is the lowest one, not a missing one. */
function rate(group: Shape, members: readonly Shape[]): Pick<Finding, 'severity' | 'score'> {
  const text = group.maybe('max_severity')?.text() ?? '';
  const score = text === '' ? null : Number(text);
  if (score !== null && (!SCORE.test(text) || score > 10)) {
    group.at('max_severity').fail('is not a CVSS score');
  }
  const words = members.flatMap(
    (member) => SEVERITY.get(member.maybe('database_specific')?.maybe('severity')?.value) ?? [],
  );
  if (words.length > 0) {
    return { severity: worst(words), score };
  }
  return score === 0 ? { severity: 'LOW', score } : rated(score);
}

function readFix(members: readonly Shape[], { name, version }: Package): Pick<Finding, 'fix'> {
  const events = members
    .flatMap((member) => member.maybe('affected')?.items() ?? [])
    .filter((affected) => affected.maybe('package')?.maybe('name')?.value === name)
    .flatMap((affected) => affected.maybe('ranges')?.items() ?? [])
    .filter((range) => range.maybe('type')?.value !== 'GIT')
    .flatMap((range) => range.at('events').items());
  const [fix] = above(
    version,
    events.flatMap((event) => event.maybe('fixed')?.text() ?? []),
  );
  if (fix !== undefined) {
    return { fix };
  }
  const isUnknown = events.length === 0 || events.some((event) => event.maybe('last_affected'));
  return isUnknown ? {} : { fix: null };
}

function readGroup(group: Shape, all: ReadonlyMap<string, Shape>, from: Package): Finding {
  const list = group.at('ids');
  const ids = list.texts();
  const [first = list.fail('is empty')] = ids;
  const members = ids.map((id) => all.get(id) ?? list.fail('has an ID without a vulnerability'));
  const aliases = [group, ...members].flatMap((one) => one.maybe('aliases')?.texts() ?? []);
  const titles = members.map(
    (member) => member.maybe('summary')?.text() || firstLine(member.maybe('details')?.text() ?? ''),
  );
  return {
    ...rate(group, members),
    ids: [...new Set([...ids, ...aliases])],
    url: osvUrl(first),
    title: titles.find(Boolean) ?? '',
    package: from.name,
    installed: [from.version],
    ...readFix(members, from),
    advice: '',
    where: [from.where],
  };
}

/** osv-scanner puts the IDs of one advisory in a group, and each vulnerability in one group. */
function readFindings(from: Package): readonly Finding[] {
  const { entry } = from;
  if (entry.maybe('groups') === null && entry.maybe('vulnerabilities') === null) {
    return [];
  }
  const vulnerabilities = entry.at('vulnerabilities').items();
  const byId = new Map(vulnerabilities.map((one) => [one.at('id').filled(), one]));
  const groups = entry.at('groups');
  const findings = groups.items().map((group) => readGroup(group, byId, from));
  const grouped = groups.items().flatMap((group) => group.at('ids').items());
  return grouped.length > 0 && grouped.length === byId.size
    ? findings
    : groups.fail('does not have each vulnerability once');
}

function readPackages(result: Shape, scope: Scope): readonly Package[] {
  const where = placeOf(refuseError(result).at('source').at('path').filled(), scope);
  return result
    .at('packages')
    .items()
    .map((entry) => {
      const found = refuseError(entry).at('package');
      return {
        name: found.at('name').filled(),
        version: found.at('version').filled(),
        entry,
        where,
      };
    });
}

/** Refuses a report of another file than the `lockfile` option, or of another `ecosystem`. */
function checkSource(
  results: Shape,
  packages: readonly Package[],
  part: Shape,
  scope: Scope,
): void {
  const lockfile = expectation(part, scope, 'lockfile');
  const paths = results.items().map((result) => result.at('source').at('path').text());
  if (lockfile !== null && !(paths.length === 1 && `/${paths[0]}`.endsWith(`/${lockfile}`))) {
    results.fail('is not one scan of the file in the lockfile option');
  }
  const ecosystem = expectation(part, scope, 'ecosystem');
  const ecosystems = packages.map(({ entry }) => entry.at('package').maybe('ecosystem')?.value);
  if (ecosystem !== null && ecosystems.some((known) => known !== ecosystem)) {
    results.fail('has a package that is not of the ecosystem option');
  }
}

/** The options that show how osv-scanner ended. */
const ENDS = ['exit-code', 'step', 'job'] as const;

/** Without an answer of osv.dev it still writes the report of a clean scan, and exits with 127. */
function checkIsClean(results: Shape, part: Shape): void {
  if (ENDS.every((key) => part.maybe(key) === null)) {
    results.fail(`is clean, or osv.dev did not answer: the part needs one of ${ENDS.join(', ')}`);
  }
}

function read(content: string, part: Shape, scope: Scope): Report {
  const results = parseReport(content).at('results');
  const packages = results.items().flatMap((result) => readPackages(result, scope));
  if (packages.length === 0) {
    results.fail('has no package, so nothing shows a scan. Does osv-scanner use --all-packages?');
  }
  checkSource(results, packages, part, scope);
  const found = packages.map((one) => readFindings(one));
  const findings = found.flat();
  checkExitCode(part, scope, findings.length > 0);
  if (findings.length === 0) {
    checkIsClean(results, part);
  }
  // Without --all-packages only the packages with a vulnerability are in the report.
  const hasAll = found.some((ofPackage) => ofPackage.length === 0);
  return {
    findings: onePerAdvisory(findings),
    scanned: hasAll ? plural(packages.length, 'package', 'packages') : '',
    incomplete: '',
    notes: [],
  };
}

export const osvScanner: ReportFormat = { keys: ['exit-code', 'lockfile', 'ecosystem'], read };
