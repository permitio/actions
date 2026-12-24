// What the field of a part says of its reports, as mrkdwn.
import type { Finding } from '#slack-notify/finding';
import { countsText, foundText, some } from '#slack-notify/finding-text';
import { type Merged, mergeFindings } from '#slack-notify/findings';
import type { Outcome } from '#slack-notify/scan/report-files';
import { codeSpan, escapeMrkdwn } from '#slack-notify/text';

const MAX_REPORTS = 8;
const WHY_CHARS = 200;
/** One report has the field for itself, and can have a reason for each of its scans. */
const ONLY_WHY_CHARS = 1000;

function merge(findings: readonly Finding[]): readonly Merged[] {
  return mergeFindings(findings.map((finding) => ({ finding, source: '', public: false })));
}

function foundLines(findings: readonly Finding[]): readonly string[] {
  return findings.length === 0 ? [] : [foundText(merge(findings))];
}

function detailText({ detail }: Outcome, maxChars: number): string {
  return detail === '' ? '' : `: ${escapeMrkdwn(detail, maxChars)}`;
}

function singleLines(outcome: Outcome): readonly string[] {
  const { why, findings, report } = outcome;
  const problem = {
    missing: ':x: There is no report, which is not a clean result.',
    unreadable: `:x: The report could not be read${detailText(outcome, ONLY_WHY_CHARS)}.`,
    incomplete: `:x: The scan is incomplete${detailText(outcome, ONLY_WHY_CHARS)}.`,
  };
  const scanned = report?.scanned ?? '';
  return [
    ...foundLines(findings),
    ...(findings.length === 0 && why === null ? [':white_check_mark: Nothing found.'] : []),
    ...(why === null ? [] : [problem[why]]),
    ...(scanned === '' ? [] : [`Scanned: ${escapeMrkdwn(scanned, WHY_CHARS)}.`]),
  ];
}

/** `` `web` (62 packages)`` */
function nameOf({ name, report }: Outcome): string {
  const scanned = report?.scanned ?? '';
  return `${codeSpan(name)}${scanned === '' ? '' : ` (${escapeMrkdwn(scanned, WHY_CHARS)})`}`;
}

/** `` `web` (62 packages): 2 critical, 1 high; incomplete: …`` */
function lineOf(outcome: Outcome): string {
  const { why, findings } = outcome;
  const problem = {
    missing: 'no report',
    unreadable: `could not be read${detailText(outcome, WHY_CHARS)}`,
    incomplete: `incomplete${detailText(outcome, WHY_CHARS)}`,
  };
  const texts = [
    ...(findings.length > 0 ? [countsText(merge(findings))] : []),
    ...(why === null ? [] : [problem[why]]),
  ];
  return `${why === null ? '' : ':x: '}${nameOf(outcome)}: ${texts.join('; ')}`;
}

/** Those that need somebody have a line each, and the clean ones share the last line. */
function linesOfAll(outcomes: readonly Outcome[]): readonly string[] {
  const broken = outcomes.filter(({ why }) => why !== null);
  const found = outcomes.filter(({ why, findings }) => why === null && findings.length > 0);
  const clean = outcomes.filter(({ why, findings }) => why === null && findings.length === 0);
  const own = [...broken, ...found].map((outcome) => lineOf(outcome));
  const names = some(
    clean.map((outcome) => nameOf(outcome)),
    MAX_REPORTS,
  );
  const left = own.length - MAX_REPORTS;
  return [
    ...own.slice(0, MAX_REPORTS),
    ...(left > 0 ? [`…and ${left} more.`] : []),
    ...(clean.length === 0 ? [] : [`:white_check_mark: Nothing found in ${names}.`]),
  ];
}

function severalLines(outcomes: readonly Outcome[]): readonly string[] {
  if (outcomes.length === 0) {
    return [':x: No name says what was scanned, which is not a clean result.'];
  }
  const found = foundLines(outcomes.flatMap(({ findings }) => findings));
  const problems = outcomes.filter(({ why }) => why !== null).length;
  return [
    ...found,
    ...(problems > 0
      ? [`:x: ${problems} of ${outcomes.length} reports without a full result.`]
      : []),
    ...linesOfAll(outcomes),
  ];
}

/** The lines about one report without a name, or about several with one each. */
export function reportLines(outcomes: readonly Outcome[]): readonly string[] {
  const [only] = outcomes;
  return only !== undefined && only.name === '' ? singleLines(only) : severalLines(outcomes);
}
