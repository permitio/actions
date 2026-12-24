// `gh api --paginate 'repos/octo/example/dependabot/alerts?state=open'`
import { readAlerts, readRating } from '#slack-notify/alerts';
import type { Finding, Report, ReportFormat } from '#slack-notify/finding';
import type { Shape } from '#slack-notify/shape';

function scoreOf(advisory: Shape): number | null {
  const all = advisory.maybe('cvss_severities');
  const scores = [all?.maybe('cvss_v4'), all?.maybe('cvss_v3'), advisory.maybe('cvss')].map(
    (cvss) => cvss?.maybe('score')?.number() ?? 0,
  );
  return scores.find((score) => score > 0) ?? null;
}

function idsOf(advisory: Shape): readonly string[] {
  const others = advisory.maybe('identifiers')?.items() ?? [];
  return [
    ...new Set([
      ...[advisory.maybe('cve_id'), advisory.at('ghsa_id')].flatMap((id) => id?.filled() ?? []),
      ...others.map((other) => other.at('value').filled()),
    ]),
  ];
}

function readFinding(alert: Shape): Finding {
  const advisory = alert.at('security_advisory');
  const vulnerability = alert.at('security_vulnerability');
  const dependency = alert.at('dependency');
  const item = dependency.at('package');
  const range = vulnerability.maybe('vulnerable_version_range')?.text() ?? '';
  const manifest = dependency.maybe('manifest_path')?.text() ?? '';
  const needed = dependency.maybe('scope')?.text() ?? '';
  return {
    ...readRating(vulnerability.maybe('severity') ?? advisory.maybe('severity')),
    score: scoreOf(advisory),
    ids: idsOf(advisory),
    url: alert.at('html_url').filled(),
    title: advisory.at('summary').text(),
    package: item.at('name').filled(),
    // GitHub does not say which version is installed.
    installed: [],
    fix: vulnerability.maybe('first_patched_version')?.at('identifier').filled() ?? null,
    advice: range === '' ? '' : `vulnerable: ${range}`,
    where: [`${manifest} (${item.at('ecosystem').filled()})`.trim()],
    ...(needed === '' ? {} : { development: needed === 'development' }),
  };
}

function read(content: string): Report {
  const { open, text } = readAlerts(content);
  return {
    findings: open.map((alert) => readFinding(alert)),
    scanned: text,
    incomplete: '',
    notes: [],
  };
}

export const dependabotAlerts: ReportFormat = { keys: [], read };
