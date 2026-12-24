// `bundle-audit check --format json`: https://github.com/rubysec/bundler-audit
import { onePerAdvisory, parseReport } from '#slack-notify/advisories';
import type { Finding, Report, ReportFormat, Severity } from '#slack-notify/finding';
import { checkExitCode } from '#slack-notify/report-options';
import type { Scope } from '#slack-notify/scope';
import type { Shape } from '#slack-notify/shape';
import { fixFromPatched } from '#slack-notify/versions';

const TYPES = ['unpatched_gem', 'insecure_source'] as const;
const LEVELS = ['critical', 'high', 'medium', 'low', 'none', 'unknown'] as const;
const SEVERITY: Readonly<Record<(typeof LEVELS)[number], Severity>> = {
  critical: 'CRITICAL',
  high: 'HIGH',
  medium: 'MEDIUM',
  low: 'LOW',
  none: 'LOW',
  unknown: 'UNKNOWN',
};

/** The URL of the source can have a password, so nothing of it is in the finding. */
const INSECURE_SOURCE: Finding = {
  severity: 'HIGH',
  score: null,
  ids: ['insecure_source'],
  url: '',
  title: 'A source of gems does not use https',
  package: '',
  installed: [],
  advice: '',
  where: ['Gemfile.lock'],
};

/** Each item of the list is one range of patched versions, such as `~> 1.2.3, >= 1.2.3.1`. */
function readFix(patched: Shape | null, installed: readonly string[]): Pick<Finding, 'fix'> {
  if (patched === null) {
    return {};
  }
  const ranges = patched.texts();
  return { fix: ranges.length === 0 ? null : fixFromPatched(ranges.join(' || '), installed) };
}

function readGem(result: Shape): Finding {
  const gem = result.at('gem');
  const advisory = result.at('advisory');
  const version = gem.maybe('version')?.filled();
  const installed = version === undefined ? [] : [version];
  const score = advisory.maybe('cvss_v4') ?? advisory.maybe('cvss_v3') ?? advisory.maybe('cvss_v2');
  // bundler-audit writes these two without their prefix.
  const cve = advisory.maybe('cve')?.filled();
  const ghsa = advisory.maybe('ghsa')?.filled();
  const ids = [
    advisory.at('id').filled(),
    ...(cve === undefined ? [] : [`CVE-${cve}`]),
    ...(ghsa === undefined ? [] : [`GHSA-${ghsa}`]),
  ];
  return {
    severity: SEVERITY[advisory.maybe('criticality')?.oneOf(LEVELS) ?? 'unknown'],
    score: score?.number() ?? null,
    ids: [...new Set(ids)],
    url: advisory.maybe('url')?.text() ?? '',
    title: advisory.maybe('title')?.text() ?? '',
    package: gem.at('name').filled(),
    installed,
    ...readFix(advisory.maybe('patched_versions'), installed),
    advice: '',
    where: [],
  };
}

function readResult(result: Shape): Finding {
  return result.at('type').oneOf(TYPES) === 'unpatched_gem' ? readGem(result) : INSECURE_SOURCE;
}

function read(content: string, part: Shape, scope: Scope): Report {
  const report = parseReport(content);
  report.at('version').filled();
  report.at('created_at').filled();
  const findings = report
    .at('results')
    .items()
    .map((result) => readResult(result));
  checkExitCode(part, scope, findings.length > 0);
  return { findings: onePerAdvisory(findings), scanned: '', incomplete: '', notes: [] };
}

export const bundlerAudit: ReportFormat = { keys: ['exit-code'], read };
