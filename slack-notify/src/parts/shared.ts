// What the types of parts share: reading the file of a part, and results that are not full ones.
import { optional } from '#slack-notify/common';
import type { List, MessageContext } from '#slack-notify/message';
import { type PartResult, type Phrase, stopped, type Stopped } from '#slack-notify/part';
import { sentences } from '#slack-notify/sentence';
import { attempt, Shape } from '#slack-notify/shape';
import { codeSpan, escapeMrkdwn, plural } from '#slack-notify/text';

const WHY_MAX_CHARS = 300;
const PATH_MAX_CHARS = 200;
export const SEE_LOG = "The run's log says why.";

/** The reason `2 open findings` for a message, or none for a count of 0. */
export function counted(
  level: Phrase['level'],
  count: number,
  one: string,
  many: string,
): readonly Phrase[] {
  return count === 0 ? [] : [{ level, text: plural(count, one, many) }];
}

/** The reason for an alert that is about the check itself, not about what it found. */
export function failure(text: string): Phrase {
  return { level: 'alert', text, failed: true };
}

/** The result of a part that is not a scan. */
export function status(
  phrases: readonly Phrase[],
  lines: readonly string[],
  lists: readonly List[] = [],
): PartResult {
  return { produced: null, phrases, lines, findings: [], lists };
}

/** A part that is not a scan and has no result. `why` is mrkdwn that ends in a full stop. */
export function noResult(phrase: string, why: string): PartResult {
  return status([failure(phrase)], [`:x: ${why}`]);
}

/** `The audit job failed. The upload step did not run.` */
export function stopsText(stops: readonly Stopped[]): string {
  return sentences(stops.map(({ text }) => text));
}

export const ONLY_COUNTS = 'this part has only counts, which the job summary always shows';

/** Why a scan of the git history has no full result, as mrkdwn. */
export function notScanned(stops: readonly Stopped[]): string {
  if (stops.length === 0) {
    return 'There is no count that can be read, so the result is not known.';
  }
  const never = stops.every((stop) => stop.result === 'skipped');
  return `${stopsText(stops)} The history was not ${never ? '' : 'fully '}scanned.`;
}

export type Source<T> = { readonly value: T } | { readonly problem: string };

/** The problem of a part whose jobs and steps did not all pass, as mrkdwn, or null. */
export function stopProblem(
  part: Shape,
  { scope }: MessageContext,
): { readonly problem: string } | null {
  const stops = stopped(part, scope);
  return stops.length === 0 ? null : { problem: `${stopsText(stops)} ${SEE_LOG}` };
}

/**
 * What `read` makes of the JSON in the `file` option, or the problem as mrkdwn. A file is not read
 * when the job or the step that writes it did not pass: it can be an old or a partial one.
 */
export function readSource<T>(
  part: Shape,
  message: MessageContext,
  read: (content: Shape) => T,
): Source<T> {
  part.at('file').filled();
  const stop = stopProblem(part, message);
  if (stop !== null) {
    return stop;
  }
  const path = optional(message.scope, part, 'file') ?? part.at('file').fail('is empty');
  const name = codeSpan(path, PATH_MAX_CHARS);
  const file = message.readFile(path);
  if (file.state === 'missing') {
    return { problem: `There is no file ${name}. ${SEE_LOG}` };
  }
  if (file.state === 'unreadable') {
    return { problem: `${name} is not readable: ${escapeMrkdwn(file.why, WHY_MAX_CHARS)}.` };
  }
  const result = attempt(() => read(Shape.parse(file.content, path)));
  return 'why' in result
    ? { problem: `It could not be read: ${escapeMrkdwn(result.why, WHY_MAX_CHARS)}.` }
    : result;
}
