// What was released, or that the release failed with how every job ended.
import {
  COMMON_KEYS,
  optionalText,
  readFields,
  readFooter,
  readMentions,
} from '#slack-notify/common';
import { InputError } from '#slack-notify/errors';
import { format, formatHeader, withoutBold } from '#slack-notify/format';
import { link } from '#slack-notify/links';
import type { BuildMessage, Field, Message } from '#slack-notify/message';
import {
  isVersion,
  type Kind,
  readDigest,
  readKind,
  readRelease,
  type Release,
} from '#slack-notify/messages/release-facts';
import { ended, type JobResult } from '#slack-notify/run';
import { resultOfJob, type Scope } from '#slack-notify/scope';
import type { Shape } from '#slack-notify/shape';
import { codeSpan, escapeMrkdwn } from '#slack-notify/text';

export const KEYS = [
  ...COMMON_KEYS,
  'name',
  'registry',
  'tag',
  'version',
  'pre-release',
  'tag-pattern',
  'latest',
  'npm-tag',
  'digest',
  'fields',
  'publish-job',
  'jobs',
  'when-released',
  'when-failed',
];
const JOB_KEYS = ['job', 'title', 'advisory', 'when-failed'];
const TITLE_MAX_CHARS = 150;

interface Job {
  readonly title: string;
  readonly result: JobResult;
  /** It can fail without stopping the release. */
  readonly advisory: boolean;
  /** Its entry in `jobs`, or null when that is only an ID. */
  readonly options: Shape | null;
}

interface Context {
  /** Has the placeholders `release.tag` and `release.version` too. */
  readonly scope: Scope;
  readonly config: Shape;
  readonly release: Release;
  readonly jobs: readonly Job[];
  /** How the jobs that publish ended together, or null when the configuration names none. */
  readonly publishing: JobResult | null;
}

function readJob(scope: Scope, id: string, options: Shape | null): Job {
  const title = options === null ? null : optionalText(scope, options, 'title');
  return {
    title: title ?? escapeMrkdwn(id),
    result: resultOfJob(scope.needs, id),
    advisory: options?.maybe('advisory')?.flag() ?? false,
    options,
  };
}

/** Every job of the `needs` input: those of `jobs` first, and no other one fails unseen. */
function readJobs(scope: Scope, config: Shape): readonly Job[] {
  const needs = scope.needs.entries().map(([id]) => id);
  const entries = config.maybe('jobs')?.items() ?? null;
  if (entries === null && needs.length === 0) {
    throw new InputError(
      'The needs input has no job. Set it to toJSON(needs), or config.jobs to [] without jobs.',
    );
  }
  const jobs = new Map<string, Shape | null>();
  for (const entry of entries ?? []) {
    if (entry.isText()) {
      jobs.set(entry.filled(), null);
    } else {
      jobs.set(entry.only(JOB_KEYS).at('job').filled(), entry);
    }
  }
  for (const id of needs) {
    if (!jobs.has(id)) {
      jobs.set(id, null);
    }
  }
  return [...jobs].map(([id, options]) => readJob(scope, id, options));
}

function jobLine({ title, result, advisory }: Job): string {
  if (result === 'success') {
    return `:white_check_mark: ${title}`;
  }
  return advisory
    ? `:warning: ${title} ${ended(result)} (advisory)`
    : `:x: ${title} ${ended(result)}`;
}

function releaseField({ url, title }: Release): Field {
  return { title: 'Release', lines: [link(url, title, TITLE_MAX_CHARS)] };
}

function nameAndVersion({ scope, config, release }: Context): string {
  return `${format(scope, config.at('name').filled())} ${escapeMrkdwn(release.version)}`;
}

/** `on npm`, or `published` when the configuration names no registry. */
function whereTo(scope: Scope, config: Shape): string {
  const registry = optionalText(scope, config, 'registry');
  return registry === null ? 'published' : `on ${registry}`;
}

/** The option with the text for `kind`; a maintenance release without one has that of a stable. */
function textForKind(option: Shape, { preRelease, maintenance }: Kind): Shape | null {
  if (option.isText()) {
    return option;
  }
  const texts = option.only(['stable', 'pre-release', 'maintenance']);
  if (preRelease) {
    return texts.maybe('pre-release');
  }
  return (maintenance ? texts.maybe('maintenance') : null) ?? texts.maybe('stable');
}

/** The text of `when-released`, which can differ by the kind of the release. */
function whenReleased({ scope, config }: Context, kind: Kind): readonly string[] {
  const option = config.maybe('when-released');
  const text = option === null ? null : textForKind(option, kind);
  return text === null ? [] : [format(scope, text.filled())];
}

/** An announcement cannot use the whole tag as a version, which a failure does. */
function forAnnouncement(scope: Scope, { tag, version }: Release): Scope {
  const own = {
    'release.tag': tag,
    get 'release.version'(): string {
      if (!isVersion(version)) {
        throw new InputError('config uses {release.version}, but the tag is not a version.');
      }
      return version;
    },
  };
  return { ...scope, own };
}

function released(context: Context): Message {
  const { scope, config, release, jobs } = context;
  const kind = readKind(scope, config, release);
  const digest = readDigest(scope, config);
  const first = `:rocket: *${nameAndVersion(context)} is ${whereTo(scope, config)}*: ${kind.text}`;
  const advisory = jobs.filter(({ result }) => result !== 'success').map((job) => jobLine(job));
  return {
    kind: 'post',
    what: 'the release announcement',
    level: 'ok',
    complete: true,
    content: {
      header: null,
      text: withoutBold(first),
      opening: [first, ...whenReleased(context, kind)],
      groups: [
        {
          title: '',
          fields: [
            releaseField(release),
            ...readFields(scope, config),
            ...(digest === null ? [] : [{ title: 'Digest', lines: [codeSpan(digest)] }]),
            ...(advisory.length === 0 ? [] : [{ title: 'Jobs', lines: advisory }]),
          ],
        },
      ],
      footer: readFooter(scope, config),
    },
  };
}

function stoppedJobs(jobs: readonly Job[]): readonly Job[] {
  return jobs.filter(({ result }) => result === 'failure' || result === 'cancelled');
}

/** The jobs that stopped, and those that did not run when only advisory jobs stopped, or none. */
function whyFailed(jobs: readonly Job[]): string {
  if (jobs.every(({ result }) => result === 'skipped')) {
    return 'no job ran';
  }
  const stopped = stoppedJobs(jobs);
  const skipped = jobs.filter(({ result, advisory }) => result === 'skipped' && !advisory);
  return (stopped.some(({ advisory }) => !advisory) ? stopped : [...stopped, ...skipped])
    .map(({ title, result }) => `${title} ${ended(result)}`)
    .join('; ');
}

/**
 * What the caller says about the first job that stopped the release, or about any failure. The
 * words of a job that did not run count only for a version that is out, which it did not check.
 */
function whenFailed({ scope, config, jobs, publishing }: Context): string | null {
  const skipped = publishing === 'success' ? jobs.filter(({ result }) => result === 'skipped') : [];
  const causes = [...stoppedJobs(jobs), ...skipped];
  const cause = causes.find(({ advisory }) => !advisory) ?? causes[0];
  const options = cause?.options ?? null;
  return (
    (options === null ? null : optionalText(scope, options, 'when-failed')) ??
    optionalText(scope, config, 'when-failed')
  );
}

interface Failure {
  readonly title: string;
  readonly state: string;
  /** What to do, unless the caller says it. */
  readonly advice: string | null;
  readonly published: boolean;
}

/** A failure unless all ended the same way: then a part of the release can be out. */
function readPublishing(scope: Scope, config: Shape): JobResult | null {
  const option = config.maybe('publish-job');
  if (option === null) {
    return null;
  }
  const ids = option.isList() ? option.texts() : [option.filled()];
  const results = ids.map((id) => resultOfJob(scope.needs, id));
  const [first = option.fail('names no job')] = results;
  return results.every((result) => result === first) ? first : 'failure';
}

/** How far the release came, which only the results of the jobs that publish tell. */
function describeFailure({ scope, config, publishing }: Context, what: string): Failure {
  const on = whereTo(scope, config);
  if (publishing === 'success') {
    return {
      title: ':rotating_light: Published, but checks failed',
      state: `${what} is ${on}, but its checks did not all pass`,
      advice: 'Check the release before anyone uses it.',
      published: true,
    };
  }
  const started = publishing === 'failure' || publishing === 'cancelled';
  return {
    title: ':x: Release failed',
    state:
      publishing === 'skipped'
        ? `${what} was not published`
        : `The release of ${what} did not finish`,
    advice: started ? `This version may be ${on} already, so check it before another try.` : null,
    published: false,
  };
}

function failed(context: Context): Message {
  const { scope, config, release, jobs } = context;
  const what = nameAndVersion(context);
  const { title, state, advice, published } = describeFailure(context, what);
  const why = whyFailed(jobs);
  const next = [whenFailed(context) ?? advice, "The run's log says why."].filter(Boolean).join(' ');
  return {
    kind: 'post',
    what: published ? 'that the checks of a release failed' : 'that the release failed',
    level: 'alert',
    complete: true,
    content: {
      header: `${title}: ${formatHeader(scope, config.at('name').filled())} ${release.version}`,
      text: `${title}: ${withoutBold(what)}: ${why}.`,
      opening: [`*${state}*: ${why}. ${next}${readMentions(scope, config, 'alert')}`],
      groups: [
        {
          title: '',
          fields: [
            release.fromEvent || published
              ? releaseField(release)
              : { title: 'Tag', lines: [codeSpan(release.tag)] },
            { title: 'Jobs', lines: jobs.map((job) => jobLine(job)) },
          ],
        },
      ],
      footer: readFooter(scope, config),
    },
  };
}

/** The outcome of a release, with every job that made it. */
export const release: BuildMessage = (config, message) => {
  config.only(KEYS);
  const facts = readRelease(message.scope, config);
  const own = { 'release.tag': facts.tag, 'release.version': facts.version };
  const scope: Scope = { ...message.scope, own };
  const jobs = readJobs(scope, config);
  const publishing = readPublishing(scope, config);
  const context: Context = { scope, config, release: facts, jobs, publishing };
  return jobs.every(({ result, advisory }) => advisory || result === 'success')
    ? released({ ...context, scope: forAnnouncement(scope, facts) })
    : failed(context);
};
