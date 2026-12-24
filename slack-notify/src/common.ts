// The options that the configuration of every message has.
import type { Block } from '#slack-notify/blocks';
import { InputError } from '#slack-notify/errors';
import { format, withoutBold } from '#slack-notify/format';
import { type Field, type Level, LEVELS, type List } from '#slack-notify/message';
import { isPerson } from '#slack-notify/person';
import { footer, JOB_RESULTS } from '#slack-notify/run';
import { plain, type Scope } from '#slack-notify/scope';
import type { Shape } from '#slack-notify/shape';
import { escapeMrkdwn } from '#slack-notify/text';

export const COMMON_KEYS = ['branch', 'commit', 'mentions'] as const;

const EMOJI = /^:[a-z0-9_+-]{1,60}:$/u;
const COMMIT = /^[0-9a-f]{40}$/u;
const DEFAULT_MAX_ITEMS = 10;
const PLACE_MAX_CHARS = 200;

/** The value of an option with its placeholders filled in, or null when it is absent or blank. */
export function optional(scope: Scope, config: Shape, key: string): string | null {
  const template = config.maybe(key)?.text() ?? '';
  const value = plain(scope, template).trim();
  return value === '' ? null : value;
}

/** An option that is mrkdwn, or null when it is absent or blank once its values are filled in. */
export function optionalText(scope: Scope, config: Shape, key: string): string | null {
  const text = format(scope, config.maybe(key)?.text() ?? '').trim();
  return text === '' ? null : text;
}

/** The `title` option as mrkdwn without bold text, because a message shows it in bold. */
export function readTitle(scope: Scope, config: Shape): string {
  return withoutBold(format(scope, config.at('title').filled()));
}

function toCount(value: string | null): number | null {
  const count = Number(value);
  return /^\d+$/u.test(value ?? '') && Number.isSafeInteger(count) ? count : null;
}

/** A count that a job gave as an output, or null when there is none that can be read. */
export function readCount(scope: Scope, config: Shape, key: string): number | null {
  return toCount(optional(scope, config, key));
}

/** {@link readCount}, but an output that holds something else than a count is an error. */
export function readCountOrBlank(scope: Scope, config: Shape, key: string): number | null {
  const value = optional(scope, config, key);
  const count = toCount(value);
  if (value !== null && count === null) {
    throw new InputError(`${config.path}.${key} does not give a whole number.`);
  }
  return count;
}

/** What the message is about: `octo/example (main)`, with the ref of the `branch` option. */
export function readPlace(
  scope: Scope,
  config: Shape,
): { readonly text: string; readonly mrkdwn: string } {
  const { repo, ref: own } = scope.run;
  const ref = optional(scope, config, 'branch') ?? own;
  return {
    text: `${repo} (${ref})`,
    mrkdwn: `${escapeMrkdwn(repo, PLACE_MAX_CHARS)} (${escapeMrkdwn(ref, PLACE_MAX_CHARS)})`,
  };
}

/** Whether a person started the run, and so waits for its result. */
export function isManual({ env }: Scope): boolean {
  return env['GITHUB_EVENT_NAME'] === 'workflow_dispatch';
}

/**
 * Whether the `post` option asks for a message when there is nothing to act on: `always`, or only
 * in a run that a person started. `usual` is the word for all other messages.
 */
export function postsClean(scope: Scope, config: Shape, usual: string): boolean {
  const post = config.maybe('post')?.oneOf([usual, 'manual', 'always']) ?? usual;
  return post === 'always' || (post === 'manual' && isManual(scope));
}

/** The last line. `branch` and `commit` are for a run that is about another ref than its own. */
export function readFooter(scope: Scope, config: Shape): Block {
  const { run } = scope;
  const branch = optional(scope, config, 'branch');
  const sha = optional(scope, config, 'commit') ?? run.sha;
  if (!COMMIT.test(sha)) {
    throw new InputError(`${config.path}.commit is not the full ID of a commit.`);
  }
  return footer({
    ...run,
    ...(branch === null ? {} : { ref: branch, refType: 'branch' }),
    sha,
    commitUrl: `${run.repoUrl}/commit/${sha}`,
  });
}

/** ` <@U0123> <@U4567>` for the people in `mentions`, or nothing. Only an alert pings. */
export function readMentions(scope: Scope, config: Shape, level: Level): string {
  const ids = (optional(scope, config, 'mentions') ?? '').split(/[\s,]+/u).filter(Boolean);
  if (ids.some((id) => !isPerson(id))) {
    throw new InputError(
      `${config.path}.mentions has something that is not the ID of a Slack user.`,
    );
  }
  return level === 'alert' ? ids.map((id) => ` <@${id}>`).join('') : '';
}

export function readEmoji(scope: Scope, config: Shape): string | null {
  const emoji = optional(scope, config, 'emoji');
  if (emoji !== null && !EMOJI.test(emoji)) {
    throw new InputError(`${config.path}.emoji is not an emoji such as :rocket:.`);
  }
  return emoji;
}

/**
 * A level, or the result of a job or a step: `success` is ok, and any other result an alert. So is
 * a level that its values leave blank, because nothing says that all is well.
 */
export function readLevel(scope: Scope, config: Shape): Level {
  if (config.maybe('level') === null) {
    return 'notice';
  }
  const value = optional(scope, config, 'level');
  const level = LEVELS.find((known) => known === value);
  if (level !== undefined) {
    return level;
  }
  if (value !== null && !JOB_RESULTS.some((known) => known === value)) {
    throw new InputError(
      `${config.path}.level is neither one of ${LEVELS.join(', ')} nor the result of a job.`,
    );
  }
  return value === 'success' ? 'ok' : 'alert';
}

/** `[{"title": "npm", "text": "…"}]`. A field whose text is blank is left out. */
export function readFields(scope: Scope, config: Shape): readonly Field[] {
  return (config.maybe('fields')?.items() ?? []).flatMap((item) => {
    const field = item.only(['title', 'text']);
    const text = format(scope, field.at('text').text()).trim();
    const title = format(scope, field.at('title').filled()).trim();
    return text === '' ? [] : [{ title, lines: [text] }];
  });
}

/** `[{"title": "Slowest", "items": ["…"], "max": 5}]`. Blank items and empty lists are left out. */
export function readLists(scope: Scope, config: Shape): readonly List[] {
  return (config.maybe('lists')?.items() ?? []).flatMap((item) => {
    const list = item.only(['title', 'items', 'max']);
    const lines = list
      .at('items')
      .items()
      .map((line) => format(scope, line.text()).trim())
      .filter((line) => line !== '')
      .map((line) => `• ${line}`);
    const title = format(scope, list.at('title').filled()).trim();
    const max = list.maybe('max')?.count() ?? DEFAULT_MAX_ITEMS;
    return lines.length === 0 ? [] : [{ title: title === '' ? '' : `*${title}*`, lines, max }];
  });
}
