// The findings of all the reports of a message: which are the same, how they count, their order.
import {
  type Finding,
  onlyDevelopment,
  SEVERITIES,
  type Severity,
  worst,
} from '#slack-notify/finding';
import { compareVersions } from '#slack-notify/versions';

/** A finding together with the part that reported it. */
interface Reported {
  readonly finding: Finding;
  /** The title of the part, as mrkdwn. */
  readonly source: string;
  /** Whether everybody may read the findings of the part. */
  readonly public: boolean;
}

/** One problem, with everything that the reports say about it. */
export interface Merged {
  readonly severity: Severity;
  /** The highest score with that severity. */
  readonly score: number | null;
  /** The best known first: a CVE, then a GHSA. */
  readonly ids: readonly string[];
  readonly url: string;
  readonly title: string;
  /** The installed versions of each package that has it, the lowest first. */
  readonly packages: ReadonlyMap<string, readonly string[]>;
  /** As in a finding, or several with a comma; undefined when it does not apply. */
  readonly fix: string | null | undefined;
  readonly advice: string;
  /** Whether a report says that only development needs the package, and none that more does. */
  readonly development: boolean;
  readonly reported: readonly Reported[];
}

/** From which severity a finding alerts. */
export const ALERT_FROM = 'HIGH';

/** Which findings count, as the options of the message say. */
export interface Rules {
  /** {@link ALERT_FROM} for a finding that has no fix yet. */
  readonly alertFromWithoutFix: Severity;
  /** From which severity a finding is worth a notice. */
  readonly noticeFrom: Severity;
  /** Whether an accepted finding is a notice, or only counted in the field of its part. */
  readonly accepted: 'notice' | 'count';
}

/** `counted`: only the field of the part has it, in its counts. */
export type Verdict = 'alert' | 'notice' | 'counted';

const ID_ORDER = ['CVE-', 'GHSA-'] as const;
const FIX_PREFIX = /^(?:>=|=|v)\s*/u;

export function unique(items: readonly string[]): readonly string[] {
  return [...new Set(items)];
}

/** What two findings share when they are the same problem. */
function keysOf(finding: Finding): readonly string[] {
  const name = finding.package.toLowerCase();
  const { ids, title, url, where } = finding;
  if (name === '') {
    return [JSON.stringify([ids, title, url, where])];
  }
  if (ids.length === 0) {
    return [JSON.stringify([name, title, url])];
  }
  const fix = finding.fix?.replace(FIX_PREFIX, '');
  return ids.flatMap((id) => [
    JSON.stringify([id.toLowerCase(), 'package', name]),
    ...(finding.fix === undefined ? [] : [JSON.stringify([id.toLowerCase(), 'fix', fix])]),
  ]);
}

interface Group {
  readonly keys: string[];
  readonly members: Reported[];
}

/** The findings in groups. Two are in one group when a chain of shared keys connects them. */
function sameProblem(reported: readonly Reported[]): readonly (readonly Reported[])[] {
  const groupOf = new Map<string, Group>();
  const groups = new Set<Group>();
  for (const one of reported) {
    const keys = keysOf(one.finding);
    const same = new Set(keys.flatMap((key) => groupOf.get(key) ?? []));
    const [group = { keys: [], members: [] }, ...others] = same;
    const added = [...others.flatMap((other) => other.keys), ...keys];
    group.keys.push(...added);
    group.members.push(...others.flatMap((other) => other.members), one);
    groups.add(group);
    for (const other of others) {
      groups.delete(other);
    }
    for (const key of added) {
      groupOf.set(key, group);
    }
  }
  return [...groups].map(({ members }) => members);
}

function fixOf(findings: readonly Finding[]): string | null | undefined {
  const fixes = new Map<string, string>();
  for (const { fix } of findings) {
    const version = fix?.replace(FIX_PREFIX, '') ?? '';
    if (version !== '' && !fixes.has(version)) {
      fixes.set(version, fix ?? '');
    }
  }
  if (fixes.size > 0) {
    return [...fixes.values()].join(', ');
  }
  return findings.some(({ fix }) => fix !== undefined) ? null : undefined;
}

/** The case of a name does not count: scanners differ in it. */
function packagesOf(findings: readonly Finding[]): ReadonlyMap<string, readonly string[]> {
  const named = findings.filter((finding) => finding.package !== '');
  const groups = Map.groupBy(named, (finding) => finding.package.toLowerCase());
  return new Map(
    [...groups].map(([key, all]) => [
      all[0]?.package ?? key,
      unique(all.flatMap(({ installed }) => installed)).toSorted(compareVersions),
    ]),
  );
}

function idRank(id: string): number {
  const rank = ID_ORDER.findIndex((prefix) => id.toUpperCase().startsWith(prefix));
  return rank === -1 ? ID_ORDER.length : rank;
}

/** What `reported` says about one problem: the worst severity, every ID, every place. */
export function join(reported: readonly Reported[]): Merged {
  const findings = reported.map(({ finding }) => finding);
  const severity = worst(findings.map((finding) => finding.severity));
  const scores = findings
    .filter((finding) => finding.severity === severity)
    .flatMap(({ score }) => score ?? []);
  const ids = unique(findings.flatMap((finding) => finding.ids));
  return {
    severity,
    score: scores.length === 0 ? null : Math.max(...scores),
    ids: ids.toSorted((a, b) => idRank(a) - idRank(b)),
    url: findings.map(({ url }) => url).find(Boolean) ?? '',
    title: findings.map(({ title }) => title).find(Boolean) ?? '',
    packages: packagesOf(findings),
    fix: fixOf(findings),
    advice: findings.map(({ advice }) => advice).find(Boolean) ?? '',
    development: onlyDevelopment(findings) ?? false,
    reported,
  };
}

/**
 * One entry for each problem. Findings are the same problem when they share an ID or an alias, and
 * the package or the fix: one update of a base image often fixes several packages, or none of them
 * has a fix. A finding without an ID or a package is the same only as an equal one.
 */
export function mergeFindings(reported: readonly Reported[]): readonly Merged[] {
  return sameProblem(reported).map((group) => join(group));
}

/** Whether a rated finding is as severe as `from`, or worse. */
export function isFrom(severity: Severity, from: Severity): boolean {
  return severity !== 'UNKNOWN' && SEVERITIES.indexOf(severity) <= SEVERITIES.indexOf(from);
}

/** A finding that nobody rated is at least a notice, because it can be a severe one. */
export function judge(merged: Merged, rules: Rules): Verdict {
  const findings = merged.reported.map(({ finding }) => finding);
  if (findings.some(({ level }) => level === 'alert')) {
    return 'alert';
  }
  const undecided = findings.filter(({ level }) => level === undefined);
  const severity = worst(undecided.map((finding) => finding.severity));
  const alertFrom = merged.fix === null ? rules.alertFromWithoutFix : ALERT_FROM;
  if (isFrom(severity, alertFrom)) {
    return 'alert';
  }
  const decided = undecided.length < findings.length;
  return decided || severity === 'UNKNOWN' || isFrom(severity, rules.noticeFrom)
    ? 'notice'
    : 'counted';
}

function compareText(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

function sortName({ packages, ids }: Merged): string {
  return [...packages.keys(), ...ids].join(' ');
}

function isCalled({ reported }: Merged): boolean {
  return reported.some(({ finding }) => finding.called);
}

/** Worst first, then by score, then what the code calls, then what has a fix, then by package. */
export function byUrgency(a: Merged, b: Merged): number {
  return (
    SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) ||
    (b.score ?? -1) - (a.score ?? -1) ||
    Number(isCalled(b)) - Number(isCalled(a)) ||
    Number(typeof b.fix === 'string') - Number(typeof a.fix === 'string') ||
    compareText(sortName(a), sortName(b))
  );
}
