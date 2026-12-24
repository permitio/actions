// Only how a job or a step ended, for one that says nothing else: a linter, an upload, the start
// of another workflow.
import { optional, optionalText, readTitle } from '#slack-notify/common';
import { type PartType, type Stopped, stopped } from '#slack-notify/part';
import { status, stopsText } from '#slack-notify/parts/shared';
import { ended, JOB_RESULTS, type JobResult } from '#slack-notify/run';
import type { Scope } from '#slack-notify/scope';
import type { Shape } from '#slack-notify/shape';

const WORST_FIRST: readonly JobResult[] = ['failure', 'cancelled', 'skipped'];

/** How jobs and steps ended together, to follow a title, which can be a plural. */
export function endedTogether(results: readonly JobResult[]): string {
  const worst = WORST_FIRST.find((result) => results.includes(result)) ?? 'success';
  return worst === 'cancelled' ? 'ended cancelled' : ended(worst);
}

/** The `result` option, for a step of another job. A step that was not reached has none. */
function given(part: Shape, scope: Scope): readonly Stopped[] {
  if (part.maybe('result') === null) {
    return [];
  }
  const value = optional(scope, part, 'result');
  const result = JOB_RESULTS.find((known) => known === value) ?? 'skipped';
  return result === 'success' ? [] : [{ text: ended(result), result }];
}

export const job: PartType = {
  keys: ['result', 'passed'],
  evaluate(part, { scope }) {
    if (['job', 'step', 'result'].every((key) => part.maybe(key) === null)) {
      part.fail('has none of job, step and result');
    }
    const title = readTitle(scope, part);
    const passed = optionalText(scope, part, 'passed') ?? 'Passed.';
    const stops = [...given(part, scope), ...stopped(part, scope)];
    if (stops.length === 0) {
      return status([], [`:white_check_mark: ${passed}`]);
    }
    const how = endedTogether(stops.map(({ result }) => result));
    const ranToEnd = stops.every(({ result }) => result === 'failure');
    return status(
      [{ level: 'alert', text: `${title} ${how}`, failed: true, ranToEnd }],
      [`:x: ${stopsText(stops)}`],
    );
  },
};
