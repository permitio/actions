// What a security scan has no full result of: its own parts, and jobs that no part is about.
import { joinPhrases, names, type Phrase, stepOfJob } from '#slack-notify/part';
import type { ShownPart } from '#slack-notify/part-fields';
import { ended } from '#slack-notify/run';
import { resultOfJob } from '#slack-notify/scope';
import { capitalized } from '#slack-notify/sentence';
import type { Shape } from '#slack-notify/shape';
import { escapeMrkdwn } from '#slack-notify/text';

const RESULT = /\{needs\.([\w-]+)\.(?:result|ended)\}/gu;

/** Whether every part that was not skipped has a full result. */
export function isComplete(parts: readonly ShownPart[]): boolean {
  return parts.every(
    ({ result }) => result.produced !== false && result.phrases.every(({ failed }) => !failed),
  );
}

/** The jobs that a `job` or a `step` option names, and those whose result a text has. */
function namedJobs(config: Shape): ReadonlySet<string> {
  const parts = config.at('parts').items();
  const steps = parts.flatMap((part) => names(part.maybe('step')));
  return new Set([
    ...parts.flatMap((part) => names(part.maybe('job'))),
    ...steps.flatMap((step) => stepOfJob(step)?.job ?? []),
    ...Array.from(JSON.stringify(config.value).matchAll(RESULT), ([, id = '']) => id),
  ]);
}

/**
 * Why each job in `needs` that failed or was cancelled is a reason for the message, when nothing in
 * the configuration has its result. It can be a scan that nobody gave a part.
 */
export function otherJobs(config: Shape, needs: Shape): readonly Phrase[] {
  const named = namedJobs(config);
  return needs
    .entries()
    .filter(([id]) => !named.has(id))
    .map(([id]) => ({ id, result: resultOfJob(needs, id) }))
    .filter(({ result }) => result === 'failure' || result === 'cancelled')
    .map(({ id, result }) => ({
      level: 'alert',
      text: `the ${escapeMrkdwn(id)} job ${ended(result)}`,
      failed: true,
    }));
}

/** The parts that have no full result, each with the reason, and what {@link otherJobs} says. */
export function gapsOf(parts: readonly ShownPart[], others: readonly Phrase[]): readonly string[] {
  const gaps = parts
    .filter((part) => !isComplete([part]))
    .map(({ title, result }) => {
      const why = joinPhrases(result.phrases.filter(({ failed }) => failed === true));
      return `${title}: ${why === '' ? 'no result' : why}`;
    });
  return [...gaps, ...others.map(({ text }) => capitalized(text))];
}
