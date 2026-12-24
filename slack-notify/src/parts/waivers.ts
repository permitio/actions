import {
  type AcceptEntry,
  acceptLine,
  type AcceptState,
  acceptState,
  readAcceptEntry,
  WARN_DAYS,
} from '#slack-notify/accept';
import { daysUntil } from '#slack-notify/days';
import { readTitle } from '#slack-notify/common';
import type { PartType } from '#slack-notify/part';
import { counted, failure, noResult, readSource, status } from '#slack-notify/parts/shared';
import { readPerson } from '#slack-notify/person';
import { attempt, type Shape } from '#slack-notify/shape';
import { escapeMrkdwn, plural } from '#slack-notify/text';

const MAX_LISTED = 20;
const PROBLEM_MAX_CHARS = 400;
const OWNER_MAX_CHARS = 60;

interface Waivers {
  readonly entries: readonly AcceptEntry[];
  /** What is wrong with the waivers, as mrkdwn. */
  readonly problems: readonly string[];
  /** What the workflow could not read, as mrkdwn, or empty when every waiver is here. */
  readonly incomplete: string;
}

function readProblem(problem: Shape): string {
  problem.only(['text', 'owner', 'slack']);
  const text = escapeMrkdwn(problem.at('text').filled(), PROBLEM_MAX_CHARS);
  const slack = readPerson(problem);
  const name = escapeMrkdwn(problem.maybe('owner')?.text() ?? '', OWNER_MAX_CHARS);
  const owner = slack === '' ? name : `<@${slack}>`;
  return owner === '' ? text : `${text} — ${owner}`;
}

/** An entry that breaks a rule waives nothing. It is a problem, and does not hide the others. */
function readWaivers(content: Shape): Waivers {
  content.only(['entries', 'problems', 'incomplete']);
  const problems = (content.maybe('problems')?.items() ?? []).map((item) => readProblem(item));
  const entries: AcceptEntry[] = [];
  for (const item of content.at('entries').items()) {
    const result = attempt(() => readAcceptEntry(item));
    if ('why' in result) {
      problems.push(`${escapeMrkdwn(result.why, PROBLEM_MAX_CHARS)}.`);
    } else {
      entries.push(result.value);
    }
  }
  const unread = content.maybe('incomplete')?.texts() ?? [];
  return { entries, problems, incomplete: escapeMrkdwn(unread.join('; '), PROBLEM_MAX_CHARS) };
}

function lines(fix: number, soon: number, inForce: number, warnDays: number): readonly string[] {
  const total = `${plural(inForce, 'waiver', 'waivers')} in force`;
  const ending = `${soon === 0 ? 'none ends' : plural(soon, 'ends', 'end')} within ${warnDays} days`;
  const emoji = soon === 0 ? ':white_check_mark:' : ':hourglass:';
  return [
    ...(fix === 0
      ? []
      : [`:rotating_light: ${plural(fix, 'waiver', 'waivers')} to fix or renew, listed below.`]),
    ...(inForce === 0 ? [] : [`${emoji} ${total}, ${ending}.`]),
  ];
}

/**
 * The findings that a repository waives until a day, from a file that the workflow writes. An
 * accepted one is a reason to post (`notice`), or only listed (`list`) or counted (`count`).
 */
export const waivers: PartType = {
  keys: ['file', 'warn-days', 'accepted'],
  evaluate: (part, message) => {
    const { now } = message.scope;
    const warnDays = part.maybe('warn-days')?.count() ?? WARN_DAYS;
    const show = part.maybe('accepted')?.oneOf(['notice', 'list', 'count']) ?? 'notice';
    const source = readSource(part, message, readWaivers);
    if ('problem' in source) {
      return noResult('a waiver check without a result', source.problem);
    }
    const { problems, incomplete } = source.value;
    const entries = source.value.entries.toSorted(
      (a, b) => daysUntil(a.until, now) - daysUntil(b.until, now),
    );
    const linesOf = (state: AcceptState): readonly string[] =>
      entries
        .filter((entry) => acceptState(entry, now, warnDays) === state)
        .map((entry) => acceptLine(entry, now, warnDays));
    const fix = [...problems.map((problem) => `:x: ${problem}`), ...linesOf('expired')];
    const soon = linesOf('ends-soon');
    const accepted = linesOf('accepted');
    const isEmpty = incomplete === '' && entries.length + problems.length === 0;
    const within = `within ${warnDays} days`;
    const title = readTitle(message.scope, part);
    return status(
      [
        ...(incomplete === '' ? [] : [failure('a waiver check without a full result')]),
        ...counted('alert', fix.length, 'waiver to fix or renew', 'waivers to fix or renew'),
        ...counted(
          'notice',
          soon.length,
          `waiver that ends ${within}`,
          `waivers that end ${within}`,
        ),
        ...(show === 'notice'
          ? counted('notice', accepted.length, 'accepted waiver', 'accepted waivers')
          : []),
      ],
      [
        ...(incomplete === '' ? [] : [`:x: Not every waiver could be read: ${incomplete}.`]),
        ...(isEmpty ? [':white_check_mark: No waiver.'] : []),
        ...lines(fix.length, soon.length, soon.length + accepted.length, warnDays),
      ],
      [
        { title: `*${title}: to fix or renew*`, lines: [...fix, ...soon], max: MAX_LISTED },
        {
          title: `*${title}: accepted*`,
          lines: show === 'count' ? [] : accepted,
          max: MAX_LISTED,
        },
      ].filter((list) => list.lines.length > 0),
    );
  },
};
