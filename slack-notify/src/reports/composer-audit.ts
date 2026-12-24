// `composer audit --format=json`: https://getcomposer.org/doc/03-cli.md#audit
import { packageEntries, parseReport } from '#slack-notify/advisories';
import type { Finding, Report, ReportFormat, Severity } from '#slack-notify/finding';
import { checkExitCode } from '#slack-notify/report-options';
import type { Scope } from '#slack-notify/scope';
import type { Shape } from '#slack-notify/shape';
import { plural } from '#slack-notify/text';
import { fixFromVulnerable } from '#slack-notify/versions';

const LEVELS = ['critical', 'high', 'medium', 'low'] as const;
const SEVERITY: Readonly<Record<(typeof LEVELS)[number], Severity>> = {
  critical: 'CRITICAL',
  high: 'HIGH',
  medium: 'MEDIUM',
  low: 'LOW',
};

/** An ID that other databases know too, unlike the path that some sources give. */
const COMMON_ID = /^(?:CVE|GHSA)-/u;

/** The entries of an object. PHP writes an empty one as an empty list. */
function entriesOf(shape: Shape | null): readonly (readonly [string, Shape])[] {
  if (shape === null || (shape.isList() && shape.items().length === 0)) {
    return [];
  }
  const entries = packageEntries(shape);
  return entries.length === 0 ? shape.fail('is empty, but not as Composer writes it') : entries;
}

function readAdvisory(name: string, advisory: Shape): Finding {
  if (advisory.at('packageName').value !== name) {
    advisory.at('packageName').fail('is not the package that has the advisory');
  }
  const severity = advisory.maybe('severity');
  const sources = advisory.maybe('sources')?.items() ?? [];
  const others = [advisory.maybe('cve'), ...sources.map((source) => source.maybe('remoteId'))]
    .map((id) => id?.text() ?? '')
    .filter((id) => COMMON_ID.test(id));
  return {
    severity: severity === null ? 'UNKNOWN' : SEVERITY[severity.oneOf(LEVELS)],
    score: null,
    ids: [...new Set([advisory.at('advisoryId').filled(), ...others])],
    url: advisory.maybe('link')?.text() ?? '',
    title: advisory.maybe('title')?.text() ?? '',
    package: name,
    installed: [],
    ...fixFromVulnerable(advisory.maybe('affectedVersions')?.text() ?? '', []),
    where: [],
  };
}

function readAdvisories(name: string, advisories: Shape): readonly Finding[] {
  const findings = advisories.items().map((advisory) => readAdvisory(name, advisory));
  return findings.length === 0 ? advisories.fail('is empty') : findings;
}

function readAbandoned(name: string, replacement: Shape): Finding {
  const other = replacement.value === null ? '' : replacement.text();
  return {
    severity: 'UNKNOWN',
    score: null,
    ids: ['abandoned'],
    url: '',
    title: 'The package is abandoned',
    package: name,
    installed: [],
    advice: other === '' ? '' : `Replace it with ${other}`,
    where: [],
  };
}

/** A package on a list of Composer, by default the one of malware. */
function readListed(name: string, entry: Shape): Finding {
  const reason = entry.maybe('reason')?.text() ?? '';
  return {
    severity: 'UNKNOWN',
    level: 'alert',
    score: null,
    ids: [entry.maybe('id')?.text() ?? ''].filter(Boolean),
    url: entry.maybe('url')?.text() ?? '',
    title: `On the list ${entry.at('listName').filled()}${reason === '' ? '' : `: ${reason}`}`,
    package: name,
    installed: [],
    advice: '',
    where: [],
  };
}

/** What Composer left out of the audit, or holds back for another reason than an advisory. */
function readGaps(report: Shape): string {
  const cooldown = entriesOf(report.at('cooldown'));
  const ignored = entriesOf(report.maybe('ignored-advisories'));
  // One error for each request that failed, so the same one can be there twice.
  const errors = report.maybe('unreachable-repositories')?.items() ?? [];
  const unreachable = new Set(errors.map((error) => error.text()));
  const gaps = [
    [cooldown.length, 'package in its cooldown', 'packages in their cooldown'],
    [ignored.length, 'package with ignored advisories', 'packages with ignored advisories'],
    [unreachable.size, 'repository that did not answer', 'repositories that did not answer'],
  ] as const;
  return gaps
    .filter(([count]) => count > 0)
    .map(([count, one, many]) => plural(count, one, many))
    .join(', ');
}

function read(content: string, part: Shape, scope: Scope): Report {
  const report = parseReport(content);
  const advisories = entriesOf(report.at('advisories'));
  const abandoned = entriesOf(report.at('abandoned'));
  const listed = entriesOf(report.at('filter'));
  const findings = [
    ...advisories.flatMap(([name, list]) => readAdvisories(name, list)),
    ...abandoned.map(([name, replacement]) => readAbandoned(name, replacement)),
    ...listed.flatMap(([name, entries]) => entries.items().map((one) => readListed(name, one))),
  ];
  checkExitCode(part, scope, findings.length > 0);
  return { findings, scanned: '', incomplete: readGaps(report), notes: [] };
}

export const composerAudit: ReportFormat = { keys: ['exit-code'], read };
