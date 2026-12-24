import { readPast } from '#slack-notify/days';
import { linkTo } from '#slack-notify/links';
import type { PartType, Phrase } from '#slack-notify/part';
import { failure, noResult, readSource, status } from '#slack-notify/parts/shared';
import type { Shape } from '#slack-notify/shape';
import { escapeMrkdwn, plural } from '#slack-notify/text';

const RESULT_MAX_CHARS = 40;

interface Run {
  /** `success` or `timed_out`; empty while the run goes on. */
  readonly conclusion: string;
  /** `completed` or `in_progress`. */
  readonly status: string;
  readonly url: string;
  readonly createdAt: string;
}

/** The first run that `gh run list --json conclusion,status,url,createdAt` prints: the newest. */
function readNewest(content: Shape): Run | null {
  const [run] = content.items();
  return run === undefined
    ? null
    : {
        conclusion: run.maybe('conclusion')?.text() ?? '',
        status: run.maybe('status')?.text() ?? '',
        url: run.at('url').text(),
        createdAt: run.at('createdAt').text(),
      };
}

interface Result {
  readonly emoji: string;
  readonly text: string;
  readonly phrases: readonly Phrase[];
}

/** `timed_out` as `timed out`. */
function words(value: string): string {
  return escapeMrkdwn(value.replaceAll('_', ' '), RESULT_MAX_CHARS) || 'unknown';
}

function resultOf(run: Run): Result {
  if (run.conclusion === '') {
    const phrases: readonly Phrase[] = [{ level: 'notice', text: 'a last run that has not ended' }];
    return { emoji: ':hourglass_flowing_sand:', text: words(run.status), phrases };
  }
  const text = words(run.conclusion);
  return run.conclusion === 'success'
    ? { emoji: ':white_check_mark:', text, phrases: [] }
    : {
        emoji: ':x:',
        text,
        phrases: [{ level: 'notice', text: `a last run that did not pass (${text})` }],
      };
}

/**
 * The newest run of another workflow. Any but a success is a notice, and so is one that is more
 * than `max-age-days` old: a workflow that no longer runs says nothing about itself.
 */
export const lastRun: PartType = {
  keys: ['file', 'max-age-days'],
  evaluate: (part, message) => {
    const maxAge = part.maybe('max-age-days')?.count() ?? Infinity;
    const source = readSource(part, message, readNewest);
    if ('problem' in source) {
      return noResult('a last run that could not be read', source.problem);
    }
    if (source.value === null) {
      return status(
        [{ level: 'notice', text: 'a workflow without a run' }],
        [':warning: There is no run.'],
      );
    }
    const { emoji, text, phrases } = resultOf(source.value);
    const linked = linkTo(source.value.url, text);
    const started = readPast(source.value.createdAt, message.scope.now);
    if (started === null) {
      return status(
        [...phrases, failure('a last run on a date that could not be read')],
        [`:x: ${linked} on a date that could not be read.`],
      );
    }
    const { day, daysAgo } = started;
    const ago = `${daysAgo === 0 ? 'less than a day' : plural(daysAgo, 'day', 'days')} ago`;
    const when = `on ${day}, ${ago}`;
    return daysAgo > maxAge
      ? status(
          [...phrases, { level: 'notice', text: `a last run from ${ago}` }],
          [`:warning: ${linked} ${when}, which is more than ${plural(maxAge, 'day', 'days')}.`],
        )
      : status(phrases, [`${emoji} ${linked} ${when}.`]);
  },
};
