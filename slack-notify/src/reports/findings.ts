// The report of a repository that merges or judges the results of its scanners with its own script.
// The README describes it.
import { type Finding, type Report, type ReportFormat, SEVERITIES } from '#slack-notify/finding';
import { Shape } from '#slack-notify/shape';

const KEYS = ['scanned', 'incomplete', 'findings', 'notes'];
const FINDING_KEYS = [
  'severity',
  'level',
  'score',
  'ids',
  'url',
  'title',
  'package',
  'installed',
  'fix',
  'advice',
  'where',
];
const MAX_SCORE = 10;

function readScore(shape: Shape | null): number | null {
  const score = shape?.number() ?? null;
  return shape !== null && score !== null && (score < 0 || score > MAX_SCORE)
    ? shape.fail(`is not from 0 to ${MAX_SCORE}`)
    : score;
}

/** A fix that is null says that there is none; without the key, a fix does not apply. */
function readFix(finding: Shape): Pick<Finding, 'fix'> {
  const isSaid = finding.entries().some(([key]) => key === 'fix');
  return isSaid ? { fix: finding.maybe('fix')?.filled() ?? null } : {};
}

function readFinding(finding: Shape): Finding {
  finding.only(FINDING_KEYS);
  const level = finding.maybe('level')?.oneOf(['alert', 'notice']);
  const ids = finding.maybe('ids')?.texts() ?? [];
  const title = finding.maybe('title')?.text() ?? '';
  if (ids.length === 0 && title.trim() === '') {
    finding.fail('has neither ids nor a title');
  }
  return {
    severity: finding.at('severity').oneOf(SEVERITIES),
    ...(level === undefined ? {} : { level }),
    score: readScore(finding.maybe('score')),
    ids,
    url: finding.maybe('url')?.text() ?? '',
    title,
    package: finding.maybe('package')?.text() ?? '',
    installed: finding.maybe('installed')?.texts() ?? [],
    ...readFix(finding),
    advice: finding.maybe('advice')?.text() ?? '',
    where: finding.maybe('where')?.texts() ?? [],
  };
}

function read(content: string): Report {
  const report = Shape.parse(content, 'report').only(KEYS);
  return {
    findings: report
      .at('findings')
      .items()
      .map((finding) => readFinding(finding)),
    scanned: report.at('scanned').filled(),
    incomplete: report.at('incomplete').texts().join('; '),
    notes: report.maybe('notes')?.texts() ?? [],
  };
}

export const findings: ReportFormat = { keys: [], read };
