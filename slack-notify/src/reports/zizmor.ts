// `zizmor --format json`: https://docs.zizmor.sh/usage/#json
import type { Finding, Report, ReportFormat, Severity } from '#slack-notify/finding';
import { Shape } from '#slack-notify/shape';

const RATED = ['High', 'Medium', 'Low', 'Informational', 'Unknown'] as const;
const CONFIDENCE = ['High', 'Medium', 'Low', 'Unknown'] as const;
const SEVERITY: Readonly<Record<(typeof RATED)[number], Severity>> = {
  High: 'HIGH',
  Medium: 'MEDIUM',
  Low: 'LOW',
  Informational: 'LOW',
  Unknown: 'UNKNOWN',
};

/** The file of a location: a local one, or one of a repository on GitHub. */
function fileOf(symbolic: Shape): string {
  const key = symbolic.at('key');
  const local = key.maybe('Local');
  // `given_path` is its name before zizmor 1.27.
  const path = local?.maybe('verbatim_path') ?? local?.maybe('given_path');
  return (path ?? key.maybe('Remote')?.maybe('path'))?.text() ?? '';
}

function placeOf(finding: Shape): readonly string[] {
  const locations = finding.maybe('locations')?.items() ?? [];
  const primary = locations.find((one) => one.at('symbolic').maybe('kind')?.value === 'Primary');
  const location = primary ?? locations[0];
  if (location === undefined) {
    return [];
  }
  const file = fileOf(location.at('symbolic'));
  const point = location.maybe('concrete')?.maybe('location')?.maybe('start_point') ?? null;
  // The rows and columns of zizmor start at 0. One line can have the same finding twice.
  const place = point === null ? [] : [point.at('row').count() + 1, point.at('column').count() + 1];
  return file === '' ? [] : [[file, ...place].join(':')];
}

function readFinding(finding: Shape): Finding {
  const determinations = finding.at('determinations');
  const severity = determinations.at('severity').oneOf(RATED);
  const confidence = determinations.at('confidence').oneOf(CONFIDENCE);
  return {
    severity: SEVERITY[severity],
    score: null,
    ids: [finding.at('ident').filled()],
    url: finding.maybe('url')?.text() ?? '',
    title: finding.at('desc').text(),
    package: '',
    installed: [],
    advice: [
      ...(severity === 'Informational' ? ['informational'] : []),
      `${confidence.toLowerCase()} confidence`,
    ].join(', '),
    where: placeOf(finding),
  };
}

function read(content: string): Report {
  const findings = Shape.parse(content, 'report').items();
  return {
    findings: findings
      .filter((finding) => finding.maybe('ignored')?.flag() !== true)
      .map((finding) => readFinding(finding)),
    // The report does not say which files zizmor read.
    scanned: '',
    incomplete: '',
    notes: [],
  };
}

export const zizmor: ReportFormat = { keys: [], read };
