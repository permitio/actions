// What a message says of findings: a line for one or for a package, and their counts, as mrkdwn.
import type { Severity } from '#slack-notify/finding';
import { byUrgency, join, type Merged, unique } from '#slack-notify/findings';
import { link } from '#slack-notify/links';
import { codeSpan, escapeMrkdwn, italic } from '#slack-notify/text';
import { compareVersions } from '#slack-notify/versions';

const MAX_PACKAGES = 3;
const MAX_VERSIONS = 3;
const MAX_FIXES = 3;
const MAX_IDS = 3;
const MAX_SOURCES = 4;
const MAX_REPORTS = 6;
const MAX_PLACES = 3;
const NAME_CHARS = 100;
const TITLE_CHARS = 120;
const ADVICE_CHARS = 160;

/** `a, b, c +2 more`. */
export function some(items: readonly string[], max: number, separator = ', '): string {
  const left = items.length - max;
  return `${items.slice(0, max).join(separator)}${left > 0 ? ` +${left} more` : ''}`;
}

function names(values: readonly string[], max: number): string {
  return some(
    values.map((value) => escapeMrkdwn(value, NAME_CHARS)),
    max,
  );
}

/** `Images (web, api): go.mod, yarn.lock; pip-audit`: who reported it, and where it is. */
export function sourcesText({ reported }: Merged): string {
  const sources = Map.groupBy(reported, ({ source }) => source);
  const texts = [...sources].map(([source, all]) => {
    const reports = unique(all.flatMap(({ finding }) => finding.report ?? []));
    const places = unique(all.flatMap(({ finding }) => finding.where));
    return [
      source,
      reports.length === 0 ? '' : ` (${names(reports, MAX_REPORTS)})`,
      places.length === 0 ? '' : `: ${names(places, MAX_PLACES)}`,
    ].join('');
  });
  return some(texts, MAX_SOURCES, '; ');
}

const RATED: Readonly<Record<Severity, string>> = {
  CRITICAL: 'critical',
  HIGH: 'high',
  MEDIUM: 'medium',
  LOW: 'low',
  UNKNOWN: 'not rated',
};

/** What to call a finding that nobody rated when its level is decided another way. */
function decidedText({ reported }: Merged): string | null {
  const levels = reported.map(({ finding }) => finding.level);
  if (levels.includes('alert')) {
    return 'to fix';
  }
  return levels.includes(undefined) ? null : 'to review';
}

/** `HIGH 7.5`, or `TO FIX` for one without a severity that alerts. */
export function severityText(merged: Merged): string {
  const { severity, score } = merged;
  if (score !== null) {
    return `${severity} ${score.toFixed(1)}`;
  }
  return severity === 'UNKNOWN' ? (decidedText(merged)?.toUpperCase() ?? severity) : severity;
}

function fixText(fix: string | null | undefined): string {
  if (fix === undefined) {
    return '';
  }
  return fix === null ? 'no fix yet' : `fix: ${names(fix.split(', '), MAX_FIXES)}`;
}

/** The page of an ID, for a report that gives no URL. */
function pageOf(id: string): string {
  if (/^CVE-\d{4}-\d+$/u.test(id)) {
    return `https://nvd.nist.gov/vuln/detail/${id}`;
  }
  return /^GHSA(?:-[0-9a-z]{4}){3}$/u.test(id) ? `https://github.com/advisories/${id}` : '';
}

function idText({ ids, url, title }: Merged): string {
  const [id = ''] = ids;
  return id === '' ? link(url, title, TITLE_CHARS) : link(url || pageOf(id), id, NAME_CHARS);
}

/** `CVE-2099-1 A title`, with a link to the advisory. */
export function advisoryText(merged: Merged): string {
  const title = merged.ids.length === 0 ? '' : escapeMrkdwn(merged.title, TITLE_CHARS);
  return `${idText(merged)} ${title}`.trim();
}

function packagesText({ packages }: Merged): string {
  const texts = [...packages].map(([name, installed]) =>
    `${codeSpan(name, NAME_CHARS)} ${names(installed, MAX_VERSIONS)}`.trim(),
  );
  return some(texts, MAX_PACKAGES);
}

/** The line of a finding in a list, as mrkdwn. */
export function findingLine(merged: Merged): string {
  const what = [`• *${severityText(merged)}*`, idText(merged), packagesText(merged)];
  return [
    what.filter(Boolean).join(' '),
    fixText(merged.fix),
    merged.ids.length === 0 ? '' : escapeMrkdwn(merged.title, TITLE_CHARS),
    ...lastTexts(merged.advice, merged),
    italic(sourcesText(merged)),
  ]
    .filter(Boolean)
    .join(' — ');
}

/** What is left to say of a finding or a package before who reported it. */
function lastTexts(advice: string, { development }: Merged): readonly string[] {
  return [escapeMrkdwn(advice, ADVICE_CHARS), development ? 'only a development dependency' : ''];
}

/** For the builds of a distribution, such as `+deb12u4`, which are one version to semver. */
const byBuild = new Intl.Collator('en', { numeric: true });

function highest(versions: readonly string[]): string | undefined {
  return versions.toSorted((a, b) => compareVersions(a, b) || byBuild.compare(a, b)).at(-1);
}

/**
 * What fixes every one of `all`, the findings of a package. A fix can have a version for each line
 * of releases, such as `1.26.19, 2.2.2`. With one installed version the highest of all is enough.
 */
function commonFix(all: readonly Merged[], installed: number): string | null | undefined {
  const fixes = unique(all.flatMap(({ fix }) => fix ?? []));
  if (fixes.length === 0) {
    return all.some(({ fix }) => fix === null) ? null : undefined;
  }
  const versions = unique(fixes.flatMap((fix) => fix.split(', ')));
  return fixes.length === 1 || installed !== 1 ? versions.join(', ') : highest(versions);
}

/** `• *HIGH 7.5* demo-lib 1.0.0 — 3 findings: A-1, A-2, A-3 — fix: 1.0.9 — Audit`. */
function packageLine(all: readonly Merged[]): string {
  const joined = join(all.flatMap(({ reported }) => reported));
  const [installed = []] = joined.packages.values();
  const fix = commonFix(all, installed.length);
  const unfixed = typeof fix === 'string' ? all.filter((one) => one.fix === null).length : 0;
  const ids = all.map((one) => idText(one));
  const advice = unique(all.map((one) => one.advice).filter(Boolean));
  return [
    `• *${severityText(joined)}* ${packagesText(joined)}`,
    `${all.length} findings: ${some(ids, MAX_IDS)}`,
    fixText(fix),
    unfixed === 0 ? '' : `${unfixed} with no fix yet`,
    ...lastTexts(advice.join('; '), joined),
    italic(sourcesText(joined)),
  ]
    .filter(Boolean)
    .join(' — ');
}

/**
 * One line for each package, in the order in which `findings` name it first, and one for each
 * finding that is not about a package.
 */
export function packageLines(findings: readonly Merged[]): readonly string[] {
  const packages = new Map<string, Merged[]>();
  for (const [index, { reported }] of findings.entries()) {
    const own = Map.groupBy(reported, ({ finding }) => finding.package.toLowerCase());
    for (const [name, reports] of own) {
      const key = name === '' ? `finding ${index}` : `package ${name}`;
      packages.set(key, [...(packages.get(key) ?? []), join(reports)]);
    }
  }
  return [...packages.values()].map((all) => {
    const [only] = all;
    return all.length === 1 && only !== undefined ? findingLine(only) : packageLine(all);
  });
}

/** `2 critical, 1 high, 3 to review`: the findings by severity, worst first. */
export function countsText(findings: readonly Merged[]): string {
  const counts = new Map<string, number>();
  for (const merged of findings.toSorted(byUrgency)) {
    const decided = merged.severity === 'UNKNOWN' ? decidedText(merged) : null;
    const label = decided ?? RATED[merged.severity];
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts].map(([label, count]) => `${count} ${label}`).join(', ');
}

/** `3 with a fix, 1 with no fix yet`, or nothing when no finding says so. */
function fixesText(findings: readonly Merged[]): string {
  const fixed = findings.filter(({ fix }) => typeof fix === 'string').length;
  const open = findings.filter(({ fix }) => fix === null).length;
  return [
    ...(fixed === 0 ? [] : [`${fixed} with a fix`]),
    ...(open === 0 ? [] : [`${open} with no fix yet`]),
  ].join(', ');
}

/** `2 critical, 1 high: 2 with a fix, 1 with no fix yet.`, or nothing without a finding. */
export function foundText(findings: readonly Merged[]): string {
  const text = [countsText(findings), fixesText(findings)].filter(Boolean).join(': ');
  return text === '' ? '' : `${text}.`;
}
