import type { Finding } from '#slack-notify/finding';
import type { Level, List, MessageContext } from '#slack-notify/message';
import { ended, type JobResult } from '#slack-notify/run';
import { resultInOutput, resultOfJob, resultOfStep, type Scope } from '#slack-notify/scope';
import type { Shape } from '#slack-notify/shape';
import { escapeMrkdwn } from '#slack-notify/text';

/** A reason for the message, as mrkdwn that joins a list: `2 verified secrets`. */
export interface Phrase {
  readonly level: 'alert' | 'notice';
  readonly text: string;
  /** The part has no full result: a job that failed, a report that cannot be read. */
  readonly failed?: boolean;
  /** The job or step behind it ran to its end, so what it checks has a result: it did not pass. */
  readonly ranToEnd?: boolean;
  /** Left out when a finding of the part alerts: that is why the job failed. */
  readonly unlessFound?: boolean;
}

/** What one part of a security scan says. */
export interface PartResult {
  /**
   * Whether a scan gave a usable result. When no part did, the message says that the scan failed.
   * Null for a part that is not a scan, such as the queue of Dependabot.
   */
  readonly produced: boolean | null;
  /** Why the message is an alert or a notice; none for a part with nothing to report. */
  readonly phrases: readonly Phrase[];
  /**
   * The mrkdwn lines of the field. The first starts with the emoji of the result, but not in a part
   * with findings: the message knows which ones are accepted, and puts the emoji there.
   */
  readonly lines: readonly string[];
  /** Listed below the fields together with those of the other parts. */
  readonly findings: readonly Finding[];
  /** Other lists below the fields. */
  readonly lists: readonly List[];
}

export interface PartType {
  /** The options of this type besides the common ones, which part-fields.ts reads. */
  readonly keys: readonly string[];
  readonly evaluate: (part: Shape, message: MessageContext) => PartResult;
}

/** The level that the phrases of a part or of a message give together. */
export function levelOf(phrases: readonly Phrase[]): Level {
  if (phrases.some((phrase) => phrase.level === 'alert')) {
    return 'alert';
  }
  return phrases.length > 0 ? 'notice' : 'ok';
}

/** The phrases as one text: alerts before notices, and a reason of several parts only once. */
export function joinPhrases(phrases: readonly Phrase[]): string {
  const alerts = phrases.filter(({ level }) => level === 'alert');
  const notices = phrases.filter(({ level }) => level === 'notice');
  return [...new Set([...alerts, ...notices].map(({ text }) => text))].join('; ');
}

export interface Stopped {
  /** `The audit job failed`, as mrkdwn without a full stop. */
  readonly text: string;
  readonly result: JobResult;
}

/** The IDs of a `job` or a `step` option: one or a list of them. */
export function names(option: Shape | null): readonly string[] {
  if (option === null) {
    return [];
  }
  return option.isList() ? option.texts() : [option.filled()];
}

const STEP_OF_JOB = /^needs\.([\w-]+)\.outputs\.([\w-]+)$/u;

/**
 * What `needs.<job>.outputs.<name>` in a `step` option names: a step of another job, by the output
 * that holds its outcome. Null for a step of this job.
 */
export function stepOfJob(id: string): { readonly job: string; readonly output: string } | null {
  const [, job, output] = STEP_OF_JOB.exec(id) ?? [];
  return job === undefined || output === undefined ? null : { job, output };
}

function stepResult(scope: Scope, id: string): { name: string; result: JobResult } {
  const other = stepOfJob(id);
  if (other === null) {
    return { name: `The ${escapeMrkdwn(id)} step`, result: resultOfStep(scope.steps, id) };
  }
  const { job, output } = other;
  return {
    name: `The ${escapeMrkdwn(output)} step of the ${escapeMrkdwn(job)} job`,
    result: resultInOutput(scope.needs, job, output),
  };
}

/**
 * The jobs in the `job` option and the steps in the `step` option that did not pass. Each option
 * holds one ID or a list of them.
 */
export function stopped(part: Shape, scope: Scope): readonly Stopped[] {
  const jobs = names(part.maybe('job')).map((id) => ({
    name: `The ${escapeMrkdwn(id)} job`,
    result: resultOfJob(scope.needs, id),
  }));
  const steps = names(part.maybe('step')).map((id) => stepResult(scope, id));
  return [...jobs, ...steps]
    .filter(({ result }) => result !== 'success')
    .map(({ name, result }) => ({ text: `${name} ${ended(result)}`, result }));
}
