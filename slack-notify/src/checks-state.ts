// Whether everything that has to be green is, and in which words the message says why not.
import type { Level } from '#slack-notify/message';
import { joinPhrases, levelOf, names } from '#slack-notify/part';
import type { ShownPart } from '#slack-notify/part-fields';
import { endedTogether } from '#slack-notify/parts/job';
import { ended, type JobResult } from '#slack-notify/run';
import { resultOfJob, type Scope } from '#slack-notify/scope';
import type { Shape } from '#slack-notify/shape';
import { codeSpan } from '#slack-notify/text';

interface StoppedJob {
  readonly id: string;
  readonly result: JobResult;
  /** Whether a part of the type `job` says it already. */
  readonly told: boolean;
  /** Whether a part of the type `check` names it, whose level then holds for it too. */
  readonly checked: boolean;
}

interface State {
  readonly level: Level;
  /** Follows the title of the message, which can be a plural: `found a problem`, `passed`. */
  readonly how: string;
  /** Whether a check found what it looks for. */
  readonly found: boolean;
  /** Whether something else did not pass. */
  readonly failed: boolean;
  readonly complete: boolean;
  /** mrkdwn sentences; empty when everything passed. */
  readonly why: string;
}

/** The jobs that the parts of one type name. */
function jobsOf(type: string, config: Shape, parts: readonly ShownPart[]): readonly string[] {
  const options = config.maybe('parts')?.items() ?? [];
  return options.flatMap((option, index) => {
    const part = parts[index];
    return part?.type === type && !part.skipped ? names(option.maybe('job')) : [];
  });
}

/** The jobs that had to pass and did not: those in `jobs`, or else every job in `needs`. */
function stoppedJobs(
  config: Shape,
  scope: Scope,
  parts: readonly ShownPart[],
): readonly StoppedJob[] {
  const ids = config.maybe('jobs')?.texts() ?? scope.needs.entries().map(([id]) => id);
  if (ids.length === 0 && config.maybe('parts') === null) {
    config.fail('has no parts, and needs has no job');
  }
  const canBeSkipped = config.maybe('allow-skipped')?.flag() ?? false;
  const told = jobsOf('job', config, parts);
  const checked = jobsOf('check', config, parts);
  return ids
    .map((id) => ({
      id,
      result: resultOfJob(scope.needs, id),
      told: told.includes(id),
      checked: checked.includes(id),
    }))
    .filter(({ result }) => result !== 'success' && !(canBeSkipped && result === 'skipped'));
}

function whyNot(
  parts: readonly ShownPart[],
  stopped: readonly StoppedJob[],
  complete: boolean,
): string {
  const phrases = joinPhrases(parts.flatMap(({ result }) => result.phrases));
  const jobs = stopped.filter(({ told }) => !told);
  const how = jobs.map(({ id, result }) => `${codeSpan(id)} ${ended(result)}`).join('; ');
  const but =
    phrases === '' && parts.length > 0 ? ', but every check that has a result passed' : '';
  const sentences = [
    `${[phrases, how].filter(Boolean).join('; ')}${but}.`,
    ...(stopped.some(({ result }) => result === 'cancelled')
      ? ['A job that hits its time limit ends cancelled.']
      : []),
    complete
      ? "The run's log has the details."
      : "Without a full result this is not a clean one: the run's log says why.",
  ];
  return sentences.join(' ');
}

function howItEnded(parts: readonly ShownPart[], jobs: readonly StoppedJob[]): string {
  const phrases = parts.flatMap(({ result }) => result.phrases);
  if (phrases.some(({ level, failed }) => level === 'alert' && failed !== true)) {
    return 'found a problem';
  }
  const failed = parts.filter(({ result }) => result.phrases.some((phrase) => phrase.failed));
  if (failed.length > 0) {
    return failed.some(({ type }) => type === 'check') ? 'did not complete' : 'did not pass';
  }
  const foundSomething = phrases.length > 0 && jobs.every(({ checked }) => checked);
  return foundSomething ? 'found something' : endedTogether(jobs.map(({ result }) => result));
}

export function stateOf(config: Shape, scope: Scope, parts: readonly ShownPart[]): State {
  const stopped = stoppedJobs(config, scope, parts);
  const jobs = stopped.filter(({ told }) => !told);
  const phrases = parts.flatMap(({ result }) => result.phrases);
  const found = phrases.some(({ failed }) => failed !== true);
  const failures = phrases.filter(({ failed }) => failed === true);
  const ranToEnd =
    failures.every((phrase) => phrase.ranToEnd) && jobs.every(({ result }) => result === 'failure');
  // A check that finds something often fails its job, and a job without a check is one itself.
  const hasCheck = parts.some(({ type }) => type === 'check');
  const isExpected = found || jobs.length === 0 || !hasCheck;
  const complete = ranToEnd && isExpected;
  const level = jobs.every(({ checked }) => checked) ? levelOf(phrases) : 'alert';
  return {
    level,
    how: howItEnded(parts, jobs),
    found,
    failed: !complete || failures.length > 0 || (jobs.length > 0 && !found),
    complete,
    why: level === 'ok' ? '' : whyNot(parts, stopped, complete),
  };
}
