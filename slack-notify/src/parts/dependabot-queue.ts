import { readCount, readTitle } from '#slack-notify/common';
import { readPast } from '#slack-notify/days';
import { link } from '#slack-notify/links';
import { type Level, LEVELS, type MessageContext } from '#slack-notify/message';
import type { PartType, Phrase } from '#slack-notify/part';
import {
  noResult,
  readSource,
  SEE_LOG,
  type Source,
  status,
  stopProblem,
} from '#slack-notify/parts/shared';
import type { Shape } from '#slack-notify/shape';
import { plural } from '#slack-notify/text';

const OVERDUE_AFTER_DAYS = 7;
const MAX_LISTED = 100;
const OVERDUE: Readonly<Record<Level, string>> = {
  alert: ':rotating_light:',
  notice: ':warning:',
  ok: ':warning:',
};

interface PullRequest {
  readonly number: number;
  readonly title: string;
  readonly url: string;
  /** The day it was opened, as 2027-01-31, or null when the date cannot be read. */
  readonly day: string | null;
  /** In days; endless when the date cannot be read, so that it is the first to look at. */
  readonly age: number;
}

interface Queue {
  readonly open: number;
  /** The age of the oldest in days, or null when no age is known. */
  readonly oldest: number | null;
  /** From the oldest; empty when only the counts are known. */
  readonly pullRequests: readonly PullRequest[];
}

function readPullRequest(item: Shape, now: Date): PullRequest {
  const opened = readPast(item.at('createdAt').text(), now);
  return {
    number: item.at('number').count(),
    title: item.at('title').text(),
    url: item.at('url').text(),
    day: opened?.day ?? null,
    age: opened?.daysAgo ?? Infinity,
  };
}

/** The list that `gh pr list --json number,title,url,createdAt` prints. */
function readList(content: Shape, now: Date): Queue {
  const pullRequests = content
    .items()
    .map((item) => readPullRequest(item, now))
    .toSorted((a, b) => (a.age === b.age ? a.number - b.number : b.age - a.age));
  const oldest = pullRequests.find((pull) => pull.day !== null)?.age ?? null;
  return { open: pullRequests.length, oldest, pullRequests };
}

function readCounts(part: Shape, message: MessageContext): Source<Queue> {
  part.at('open').filled();
  part.at('oldest-days').filled();
  const stop = stopProblem(part, message);
  if (stop !== null) {
    return stop;
  }
  const open = readCount(message.scope, part, 'open');
  const oldest = readCount(message.scope, part, 'oldest-days');
  if (open === null) {
    return { problem: `The pull requests were not counted. ${SEE_LOG}` };
  }
  const pulls = plural(open, 'pull request is', 'pull requests are');
  if (open > 0 && oldest === null) {
    return { problem: `${pulls} open, but the age of the oldest is not known.` };
  }
  return open === 0 && (oldest ?? 0) > 0
    ? { problem: `${pulls} open, but the oldest is ${age(oldest ?? 0)}.` }
    : { value: { open, oldest, pullRequests: [] } };
}

function age(days: number): string {
  return days === 0 ? 'less than a day old' : `${plural(days, 'day', 'days')} old`;
}

function line(pull: PullRequest, overdue: boolean): string {
  const mark = overdue ? ':warning: ' : '';
  const label = link(pull.url, `#${pull.number} ${pull.title}`);
  const opened =
    pull.day === null
      ? 'on a date that could not be read'
      : `${pull.day} (${plural(pull.age, 'day', 'days')} ago)`;
  return `• ${mark}${label}, opened ${opened}`;
}

/**
 * The open pull requests of Dependabot, from two counts or from a list in a file. One that is open
 * for more than `overdue-after` days is overdue, which gives the message the level in `overdue`.
 */
export const dependabotQueue: PartType = {
  keys: ['open', 'oldest-days', 'file', 'overdue-after', 'overdue'],
  evaluate: (part, message) => {
    const { scope } = message;
    const overdueAfter = part.maybe('overdue-after')?.count() ?? OVERDUE_AFTER_DAYS;
    const level = part.maybe('overdue')?.oneOf(LEVELS) ?? 'ok';
    const source =
      part.maybe('file') === null
        ? readCounts(part, message)
        : readSource(part, message, (content) => readList(content, scope.now));
    if ('problem' in source) {
      return noResult('a Dependabot queue that was not counted', source.problem);
    }
    const { open, oldest, pullRequests } = source.value;
    if (open === 0) {
      return status([], [':white_check_mark: No open pull request.']);
    }
    const late = pullRequests.filter((pull) => pull.age > overdueAfter).length;
    const overdue = late > 0 || (oldest ?? 0) > overdueAfter;
    const text =
      late > 0
        ? plural(late, 'overdue Dependabot pull request', 'overdue Dependabot pull requests')
        : `a Dependabot pull request open for ${plural(oldest ?? 0, 'day', 'days')}`;
    const phrases: readonly Phrase[] = overdue && level !== 'ok' ? [{ level, text }] : [];
    const count = plural(open, 'open pull request', 'open pull requests');
    const since = oldest === null ? '' : `, the oldest ${age(oldest)}`;
    const title = readTitle(scope, part);
    const lines = pullRequests.map((pull) => line(pull, pull.age > overdueAfter));
    return status(
      phrases,
      [`${overdue ? OVERDUE[level] : ':inbox_tray:'} ${count}${since}.`],
      lines.length === 0 ? [] : [{ title: `*${title}*`, lines, max: MAX_LISTED }],
    );
  },
};
