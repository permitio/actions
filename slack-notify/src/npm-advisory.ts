// The advisories of the npm registry, as pnpm audit and bun audit write them.
import { lastSegment } from '#slack-notify/advisories';
import { cvssScore, rated } from '#slack-notify/cvss';
import type { Finding, Severity } from '#slack-notify/finding';
import type { Shape } from '#slack-notify/shape';

const SEVERITY: ReadonlyMap<string, Severity> = new Map([
  ['critical', 'CRITICAL'],
  ['high', 'HIGH'],
  ['moderate', 'MEDIUM'],
  ['low', 'LOW'],
  ['info', 'LOW'],
]);

function readScore(advisory: Shape): number | null {
  const cvss = advisory.maybe('cvss');
  const score = cvss?.maybe('score')?.number() ?? 0;
  const vector = cvss?.maybe('vectorString')?.text() ?? '';
  return rated(score > 0 ? score : cvssScore(vector)).score;
}

/** The number or the text that the registry gave the advisory, or empty. */
function readNumber(id: Shape | null): string {
  if (id === null) {
    return '';
  }
  return id.isText() ? id.text().trim() : String(id.count());
}

export function readNpmAdvisory(
  advisory: Shape,
): Pick<Finding, 'severity' | 'score' | 'ids' | 'url' | 'title'> {
  const url = advisory.maybe('url')?.text() ?? '';
  const score = readScore(advisory);
  const number = readNumber(advisory.maybe('id'));
  const known = advisory.maybe('github_advisory_id')?.text().trim() ?? '';
  const cves = advisory.maybe('cves')?.items() ?? [];
  return {
    severity: SEVERITY.get(advisory.at('severity').text()) ?? rated(score).severity,
    score,
    // The URL ends with the GHSA ID, also when the report has no other place for it.
    ids: [known || lastSegment(url) || number, ...cves.map((cve) => cve.text())].filter(Boolean),
    url,
    title: (advisory.maybe('title') ?? advisory.maybe('summary'))?.text() ?? '',
  };
}
