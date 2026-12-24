// `pnpm audit --json`: https://pnpm.io/cli/audit
import { onePerAdvisory, packageEntries, parseReport } from '#slack-notify/advisories';
import type { Finding, Report, ReportFormat } from '#slack-notify/finding';
import { readNpmAdvisory } from '#slack-notify/npm-advisory';
import { checkExitCode } from '#slack-notify/report-options';
import type { Scope } from '#slack-notify/scope';
import type { Shape } from '#slack-notify/shape';
import { plural } from '#slack-notify/text';
import { fixFromPatched, fixFromVulnerable } from '#slack-notify/versions';

const LEVELS = ['critical', 'high', 'moderate', 'low', 'info'] as const;

/** What an advisory of the registry has in place of a range when nothing fixes it. */
const NO_FIX = '<0.0.0';

function readInstalled(advisory: Shape): readonly string[] {
  const findings = advisory.maybe('findings');
  if (findings === null) {
    return [];
  }
  const versions = findings.items().map((finding) => finding.at('version').filled());
  return versions.length === 0 ? findings.fail('is empty') : [...new Set(versions)];
}

/** pnpm leaves the patched versions out when it cannot tell them from the vulnerable ones. */
function readFix(advisory: Shape, installed: readonly string[]): Pick<Finding, 'fix' | 'advice'> {
  const patched = advisory.maybe('patched_versions')?.text().trim() ?? '';
  if (patched === NO_FIX || advisory.maybe('patched_versions_unpublished')?.flag() === true) {
    return { fix: null, advice: '' };
  }
  return patched === ''
    ? fixFromVulnerable(advisory.maybe('vulnerable_versions')?.text() ?? '', installed)
    : { fix: fixFromPatched(patched, installed), advice: '' };
}

function readAdvisory(advisory: Shape): Finding {
  const known = readNpmAdvisory(advisory);
  const installed = readInstalled(advisory);
  return {
    ...known,
    ids: known.ids.length === 0 ? advisory.fail('has no ID') : known.ids,
    package: advisory.at('module_name').filled(),
    installed,
    ...readFix(advisory, installed),
    where: [],
  };
}

/**
 * The levels that pnpm counts and does not describe, because its settings or `--audit-level` leave
 * them out. Some versions of pnpm count every path to a package, so a count can be above the
 * advisories.
 */
function readLeftOut(metadata: Shape, advisories: readonly Shape[]): string {
  const levels = advisories.map((advisory) => advisory.at('severity').oneOf(LEVELS));
  const leftOut = LEVELS.flatMap((level) => {
    const shape = metadata.at('vulnerabilities').at(level);
    const count = shape.count();
    const described = levels.filter((known) => known === level).length;
    if (count < described) {
      shape.fail('does not agree with the advisories');
    }
    return count > 0 && described === 0 ? [`${count} ${level}`] : [];
  });
  return leftOut.length === 0
    ? ''
    : `pnpm counts ${leftOut.join(', ')} that the report leaves out, by its settings or audit level`;
}

function read(content: string, part: Shape, scope: Scope): Report {
  const report = parseReport(content);
  const metadata = report.at('metadata');
  const packages = metadata.at('totalDependencies');
  if (packages.count() === 0) {
    packages.fail('is 0, so nothing was scanned');
  }
  const advisories = packageEntries(report.at('advisories')).map(([, advisory]) => advisory);
  const incomplete = readLeftOut(metadata, advisories);
  checkExitCode(part, scope, advisories.length > 0);
  return {
    findings: onePerAdvisory(advisories.map((advisory) => readAdvisory(advisory))),
    scanned: plural(packages.count(), 'package', 'packages'),
    incomplete,
    notes: [],
  };
}

export const pnpmAudit: ReportFormat = { keys: ['exit-code'], read };
