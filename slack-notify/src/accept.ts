// Findings that a repository accepts until a date, because it cannot fix them yet.
import { daysUntil, isDay } from '#slack-notify/days';
import type { Finding } from '#slack-notify/finding';
import { readPerson } from '#slack-notify/person';
import type { Shape } from '#slack-notify/shape';
import { codeSpan, escapeMrkdwn, plural } from '#slack-notify/text';

export interface AcceptEntry {
  readonly id: string;
  /** The package it is about, or empty for every package. */
  readonly package: string;
  /** The only installed version it is about, or empty. */
  readonly version: string;
  /** The name of the only report it is about, for a part that reads several, or empty. */
  readonly report: string;
  /** The file that has the entry, or empty. */
  readonly file: string;
  /** The last day on which the entry counts, as 2027-01-31. */
  readonly until: string;
  readonly reason: string;
  /** Who renews it, or empty. */
  readonly owner: string;
  /** The Slack ID of the owner, or empty. */
  readonly slack: string;
}

export type AcceptState = 'accepted' | 'ends-soon' | 'expired';

const KEYS = [
  'id',
  'package',
  'version',
  'report',
  'file',
  'until',
  'reason',
  'owner',
  'slack',
] as const;
const CVE = /^CVE-/iu;
const REASON_MAX_CHARS = 400;

/** Somebody has to look at an entry that ends within so many days. */
export const WARN_DAYS = 30;

/** One entry. It needs a reason and a last day, because nothing is accepted for ever. */
export function readAcceptEntry(entry: Shape): AcceptEntry {
  entry.only(KEYS);
  const until = entry.at('until').filled();
  if (!isDay(until)) {
    entry.at('until').fail('is not a day such as 2027-01-31');
  }
  return {
    id: entry.at('id').filled(),
    package: entry.maybe('package')?.text() ?? '',
    version: entry.maybe('version')?.text() ?? '',
    report: entry.maybe('report')?.text() ?? '',
    file: entry.maybe('file')?.text() ?? '',
    until,
    reason: entry.at('reason').filled(),
    owner: entry.maybe('owner')?.text() ?? '',
    slack: readPerson(entry),
  };
}

/**
 * Whether the entry names `finding`, for which the reports together give `ids`. An advisory can
 * join findings with a CVE each, and an entry for one of these does not accept the others.
 */
function names(entry: AcceptEntry, finding: Finding, ids: readonly string[]): boolean {
  const has = (some: readonly string[]): boolean =>
    some.some((id) => id.toLowerCase() === entry.id.toLowerCase());
  const isOther = CVE.test(entry.id) && finding.ids.some((id) => CVE.test(id));
  return has(finding.ids) || (has(ids) && !isOther);
}

/** Whether the entry is about `finding`, for which the reports together give `ids`. */
export function covers(entry: AcceptEntry, finding: Finding, ids: readonly string[]): boolean {
  const { installed } = finding;
  return (
    names(entry, finding, ids) &&
    (entry.package === '' || entry.package.toLowerCase() === finding.package.toLowerCase()) &&
    (entry.version === '' ||
      (installed.length > 0 && installed.every((version) => version === entry.version))) &&
    (entry.report === '' || entry.report === finding.report)
  );
}

export function acceptState({ until }: AcceptEntry, now: Date, warnDays: number): AcceptState {
  const left = daysUntil(until, now);
  if (left < 0) {
    return 'expired';
  }
  return left <= warnDays ? 'ends-soon' : 'accepted';
}

function when(left: number): string {
  if (left < 0) {
    return `ended ${plural(-left, 'day', 'days')} ago`;
  }
  return left === 0 ? 'ends today' : `${plural(left, 'day', 'days')} left`;
}

const EMOJI: Readonly<Record<AcceptState, string>> = {
  accepted: ':white_check_mark:',
  'ends-soon': ':hourglass:',
  expired: ':x:',
};

/**
 * An entry as a line of a list. Only one that somebody must act on pings its owner. `unused` is an
 * entry that no finding matches any more.
 */
export function acceptLine(
  entry: AcceptEntry,
  now: Date,
  warnDays: number,
  unused = false,
): string {
  const ends = acceptState(entry, now, warnDays);
  const state = unused ? 'expired' : ends;
  const note = `${when(daysUntil(entry.until, now))}${unused ? ', matches no finding' : ''}`;
  const owner =
    entry.slack !== '' && state !== 'accepted'
      ? `<@${entry.slack}>`
      : escapeMrkdwn(entry.owner, 60);
  return [
    `${EMOJI[state]} ${codeSpan(entry.id)}`,
    ...(entry.package === '' ? [] : [` ${codeSpan(entry.package)}`]),
    ...(entry.version === '' ? [] : [` ${escapeMrkdwn(entry.version, 60)}`]),
    ...(entry.report === '' ? [] : [` in ${escapeMrkdwn(entry.report, 60)}`]),
    ` until ${entry.until} (${note})`,
    ...(entry.file === '' ? [] : [` in ${codeSpan(entry.file)}`]),
    `: ${escapeMrkdwn(entry.reason, REASON_MAX_CHARS)}`,
    ...(owner === '' ? [] : [` — ${owner}`]),
  ].join('');
}
