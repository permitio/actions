import {
  type Block,
  fields,
  header,
  MAX_BLOCKS,
  section,
  type SlackPayload,
} from '#slack-notify/blocks';
import type { Scope } from '#slack-notify/scope';
import type { Shape } from '#slack-notify/shape';

/** `alert` needs somebody now, `notice` somebody some day, `ok` nobody. */
export const LEVELS = ['alert', 'notice', 'ok'] as const;
export type Level = (typeof LEVELS)[number];

export const EMOJI: Readonly<Record<Level, string>> = {
  alert: ':rotating_light:',
  notice: ':information_source:',
  ok: ':white_check_mark:',
};

export type ReportFile =
  | { readonly state: 'read'; readonly content: string }
  | { readonly state: 'missing' }
  | { readonly state: 'unreadable'; readonly why: string };

export interface MessageContext {
  readonly scope: Scope;
  /** Reads a file of the workspace that a configuration names. */
  readonly readFile: (path: string) => ReportFile;
}

/** A titled text of one or more mrkdwn lines, which Slack shows in two columns. */
export interface Field {
  /** Left out when it is empty. */
  readonly title: string;
  readonly lines: readonly string[];
}

export interface FieldGroup {
  /** Shown above the fields, unless it is empty. */
  readonly title: string;
  readonly fields: readonly Field[];
}

/** A titled list of mrkdwn lines, of which at most `max` are shown. */
export interface List {
  readonly title: string;
  readonly lines: readonly string[];
  readonly max: number;
}

/** What a message says, in this order. Every text but `header` is mrkdwn. */
export interface Content {
  /** Plain text in large type; null for a message that nobody has to act on. */
  readonly header: string | null;
  /** What a notification shows. */
  readonly text: string;
  readonly opening: readonly string[];
  readonly groups?: readonly FieldGroup[];
  readonly lists?: readonly List[];
  readonly closing?: readonly string[];
  readonly footer: Block;
}

export interface Post {
  readonly kind: 'post';
  /** Completes "Posted … to Slack." in the log, which can be public. */
  readonly what: string;
  /** What to do when there is no webhook to post to, for the log and for the job summary. */
  readonly whenNotPosted?: { readonly text: string; readonly markdown: string };
  readonly level: Level;
  /** False when a check left no usable result, so the message does not tell everything. */
  readonly complete: boolean;
  /** What has no full result and why, for the log, which can be public. */
  readonly gaps?: readonly string[];
  readonly content: Content;
  /** What a dry run shows of the content, when an output must not have all of it. */
  readonly preview?: Content;
  /** Markdown for the job summary, which can be public: a finding only of a public part. */
  readonly summary?: string;
}

/** Why there is nothing to post. The `gaps` are those of a {@link Post}. */
interface Nothing {
  readonly kind: 'nothing';
  readonly why: string;
  readonly gaps?: readonly string[];
}

export type Message = Post | Nothing;

/** Makes a message from the `config` input. */
export type BuildMessage = (config: Shape, message: MessageContext) => Message;

const MAX_FIELDS = 10;
const MAX_SECTION_CHARS = 2900;

/** The lines in as many sections as they need. */
function listSections(list: List): readonly string[] {
  const left = list.lines.length - Math.min(list.lines.length, list.max);
  const lines = [
    ...(list.title === '' ? [] : [list.title]),
    ...list.lines.slice(0, list.max),
    ...(left > 0 ? [`…and ${left} more.`] : []),
  ];
  const sections: string[] = [];
  let current = '';
  for (const line of lines) {
    if (current !== '' && current.length + line.length + 1 > MAX_SECTION_CHARS) {
      sections.push(current);
      current = '';
    }
    current = current === '' ? line : `${current}\n${line}`;
  }
  return current === '' ? sections : [...sections, current];
}

function groupBlocks(group: FieldGroup): readonly Block[] {
  const texts = group.fields.map(({ title, lines }) =>
    [...(title === '' ? [] : [`*${title}*`]), ...lines].join('\n'),
  );
  const blocks: Block[] = group.title === '' ? [] : [section(`*${group.title}*`)];
  for (let index = 0; index < texts.length; index += MAX_FIELDS) {
    blocks.push(fields(texts.slice(index, index + MAX_FIELDS)));
  }
  return blocks;
}

const LEFT_OUT = section('_The rest is left out, because the message is too long for Slack._');

function charsOf(blocks: readonly Block[]): number {
  return JSON.stringify(blocks).length;
}

/** The first of `blocks` that fit into a message with `others`, and a note when some do not. */
function fitting(
  blocks: readonly Block[],
  others: readonly Block[],
  maxChars: number,
): readonly Block[] {
  const all = [...others, ...blocks];
  if (all.length <= MAX_BLOCKS && charsOf(all) <= maxChars) {
    return blocks;
  }
  const kept: Block[] = [];
  let room = maxChars - charsOf([...others, LEFT_OUT]);
  for (const block of blocks.slice(0, Math.max(MAX_BLOCKS - others.length - 1, 0))) {
    room -= charsOf([block]);
    if (room < 0) {
      break;
    }
    kept.push(block);
  }
  return [...kept, LEFT_OUT];
}

/** The message with at most 50 blocks, and with `maxChars` characters of them as JSON. */
export function compose(content: Content, maxChars = Number.POSITIVE_INFINITY): SlackPayload {
  const start = [
    ...(content.header === null ? [] : [header(content.header)]),
    ...content.opening.map((text) => section(text)),
  ];
  const middle = [
    ...(content.groups ?? []).flatMap((group) => groupBlocks(group)),
    ...(content.lists ?? []).flatMap((list) => listSections(list)).map((text) => section(text)),
  ];
  const end = [...(content.closing ?? []).map((text) => section(text)), content.footer];
  return {
    text: content.text,
    blocks: [...start, ...fitting(middle, [...start, ...end], maxChars), ...end],
    unfurl_links: false,
    unfurl_media: false,
  };
}
