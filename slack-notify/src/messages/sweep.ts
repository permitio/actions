// What a sweep of leftover test environments found, deleted and could not delete. The message
// never names an environment: it points to the job summary.
import {
  COMMON_KEYS,
  isManual,
  optional,
  optionalText,
  readCountOrBlank,
  readFooter,
  readMentions,
} from '#slack-notify/common';
import { InputError } from '#slack-notify/errors';
import { formatUrl, withoutBold } from '#slack-notify/format';
import { linkTo } from '#slack-notify/links';
import { type BuildMessage, EMOJI, type Level } from '#slack-notify/message';
import { ended, type JobResult } from '#slack-notify/run';
import { resultOfJob, type Scope } from '#slack-notify/scope';
import { sentence } from '#slack-notify/sentence';
import type { Shape } from '#slack-notify/shape';
import { escapeMrkdwn, plural } from '#slack-notify/text';

export const KEYS = [
  ...COMMON_KEYS,
  'job',
  'exit-code',
  'found',
  'deleted',
  'failed',
  'mode',
  'max-age-hours',
  'guide',
  'how-to-delete',
  'why-left',
  'why-exit-2',
];
const MODES = ['delete', 'list', 'dry-run'] as const;
const HOURS = /^\d{1,6}(?:\.\d{1,3})?$/u;

interface Counts {
  readonly found: number;
  readonly deleted: number;
  /** Still there, because it could not be deleted. */
  readonly failed: number;
}

interface Sweep {
  readonly job: string;
  readonly result: JobResult;
  readonly exitCode: number | null;
  readonly counts: Counts | null;
  /** Null when the sweep did not say it. */
  readonly deletes: boolean | null;
}

function readCounts(scope: Scope, config: Shape): Counts | null {
  const found = readCountOrBlank(scope, config, 'found');
  const deleted = readCountOrBlank(scope, config, 'deleted');
  const failed = readCountOrBlank(scope, config, 'failed');
  if (found === null && deleted === null && failed === null) {
    return null;
  }
  if (found === null || deleted === null || failed === null) {
    throw new InputError(`${config.path} gives only some of found, deleted and failed.`);
  }
  return { found, deleted, failed };
}

function readDeletes(scope: Scope, config: Shape): boolean | null {
  const mode = optional(scope, config, 'mode');
  if (mode !== null && !MODES.some((known) => known === mode)) {
    throw new InputError(`${config.path}.mode does not give one of ${MODES.join(', ')}.`);
  }
  return mode === null ? null : mode === 'delete';
}

/** `6 hours`: the age from which an environment is a leftover. */
function readMaxAge(scope: Scope, config: Shape): string {
  const given = config.maybe('max-age-hours')?.value;
  const value =
    typeof given === 'number' ? String(given) : (optional(scope, config, 'max-age-hours') ?? '');
  if (!HOURS.test(value) || Number(value) === 0) {
    throw new InputError(`${config.path}.max-age-hours does not give a number of hours.`);
  }
  return `${value} ${Number(value) === 1 ? 'hour' : 'hours'}`;
}

/** Whether the counts are those of a sweep that passed: it deletes all that it found, or none. */
function fit({ found, deleted, failed }: Counts, deletes: boolean): boolean {
  return failed === 0 && deleted === (deletes ? found : 0);
}

function countsText({ found, deleted, failed }: Counts): string {
  return `${found} found, ${deleted} deleted, ${failed} still there`;
}

/** Why the sweep has no result that can be used. */
function whyIncomplete(state: Sweep, whyExit2: string): string {
  const { job, result, exitCode, counts, deletes } = state;
  const how = `the ${escapeMrkdwn(job)} job ${ended(result)}`;
  if (exitCode === null) {
    return `${how}, and the sweep gave no result`;
  }
  if (exitCode === 2) {
    return whyExit2;
  }
  if (exitCode !== 0) {
    return `the sweep ended with exit code ${exitCode}, and ${how}`;
  }
  if (counts === null) {
    return `the sweep gave no counts, and ${how}`;
  }
  if (result !== 'success') {
    return `${how} after the sweep`;
  }
  return deletes === null
    ? 'the sweep did not say whether it deletes or only lists'
    : `the sweep passed, but its counts do not fit: ${countsText(counts)}`;
}

interface Said {
  readonly level: Level;
  readonly emoji: string;
  /** Only an alert has one. */
  readonly header: string | null;
  readonly text: string;
  readonly complete: boolean;
}

function couldNotDelete(counts: Counts): Said {
  return {
    level: 'alert',
    emoji: ':x:',
    header: 'Leftover scratch environments could not all be deleted',
    text:
      `*${countsText(counts)}.* The job summary says what the API answered for each one that is ` +
      'still there.',
    complete: true,
  };
}

function didNotComplete(why: string): Said {
  return {
    level: 'alert',
    emoji: ':x:',
    header: 'Scratch environment sweep did not complete',
    text:
      `*The sweep did not run to its end.* ${sentence(why)} There is no result, which is not a ` +
      'clean one. Read the log and run the workflow again.',
    complete: false,
  };
}

function leftovers(scope: Scope, config: Shape, found: number, deletes: boolean): Said {
  const repo = escapeMrkdwn(scope.run.repo);
  const what = plural(found, 'leftover scratch environment', 'leftover scratch environments');
  const howToDelete =
    optionalText(scope, config, 'how-to-delete') ??
    'Start the workflow in its delete mode to delete them.';
  const whyLeft =
    optionalText(scope, config, 'why-left') ?? 'The log of the run that left one says why.';
  return {
    level: deletes ? 'ok' : 'notice',
    emoji: deletes ? ':wastebasket:' : EMOJI.notice,
    header: null,
    text: deletes
      ? `*${what} deleted in ${repo}.* The job summary lists what was deleted. ${whyLeft}`
      : `*${what} found in ${repo}, none deleted.* This run only lists them, in its job ` +
        `summary. ${howToDelete}`,
    complete: true,
  };
}

function none({ run }: Scope, maxAge: string): Said {
  return {
    level: 'ok',
    emoji: EMOJI.ok,
    header: null,
    text: `*No leftover scratch environment in ${escapeMrkdwn(run.repo)}*: none older than ${maxAge}.`,
    complete: true,
  };
}

function read(scope: Scope, config: Shape): Sweep {
  const job = config.at('job').filled();
  return {
    job,
    result: resultOfJob(scope.needs, job),
    exitCode: readCountOrBlank(scope, config, 'exit-code'),
    counts: readCounts(scope, config),
    deletes: readDeletes(scope, config),
  };
}

function say(scope: Scope, config: Shape): Said {
  const maxAge = readMaxAge(scope, config);
  const state = read(scope, config);
  const { result, exitCode, counts, deletes } = state;
  // What is still there matters more than how the job ended.
  if (exitCode === 1 && counts !== null && counts.failed > 0) {
    return couldNotDelete(counts);
  }
  const isKnown = result === 'success' && exitCode === 0 && counts !== null && deletes !== null;
  if (!isKnown || !fit(counts, deletes)) {
    const whyExit2 =
      optionalText(scope, config, 'why-exit-2') ??
      'the API key is not set or is a wrong one, or the environments could not be listed';
    return didNotComplete(whyIncomplete(state, whyExit2));
  }
  return counts.found === 0 ? none(scope, maxAge) : leftovers(scope, config, counts.found, deletes);
}

const WHAT: Readonly<Record<Level, string>> = {
  alert: 'the alert of the sweep',
  notice: 'the notice of the sweep',
  ok: 'the result of the sweep',
};

export const sweep: BuildMessage = (config, { scope }) => {
  config.only(KEYS);
  const { level, emoji, header, text, complete } = say(scope, config);
  const guide = formatUrl(scope, config.at('guide').filled());
  const nothingFound = emoji === EMOJI.ok;
  if (nothingFound && !isManual(scope)) {
    return { kind: 'nothing', why: 'The sweep found no leftover, so there is nothing to post.' };
  }
  const { repo } = scope.run;
  const first = header === null ? emoji : `${EMOJI.alert} ${header}: ${escapeMrkdwn(repo)}.`;
  return {
    kind: 'post',
    what: WHAT[level],
    level,
    complete,
    content: {
      header: header === null ? null : `${EMOJI.alert} ${header}: ${repo}`,
      text: withoutBold(`${first} ${text}`),
      opening: [`${emoji} ${text}${readMentions(scope, config, level)}`],
      closing: [linkTo(guide, nothingFound ? 'How the sweep works' : 'What to do')],
      footer: readFooter(scope, config),
    },
  };
};
