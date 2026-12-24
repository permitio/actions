import { SlackFormatError } from '#slack-notify/errors';
import { PERSON_ID } from '#slack-notify/person';
import { oneLine } from '#slack-notify/text';

// Slack's rules for a message, from its docs:
// - https://docs.slack.dev/block-kit/: at most 50 blocks in a message.
// - .../reference/block-kit/blocks/header-block: a plain_text object of at most 150
//   characters.
// - .../reference/block-kit/blocks/section-block: a text object of 1 to 3000
//   characters, or 1 to 10 fields of at most 2000 each, or both.
// - .../reference/block-kit/blocks/context-block: 1 to 10 elements.
// - .../reference/block-kit/composition-objects/text-object: 1 to 3000 characters. Without
//   `verbatim: true`, Slack turns the URLs and channel names in a mrkdwn text into links.
// - .../reference/methods/chat.postMessage: the top-level text is what notifications and
//   screen readers show; Slack advises at most 4000 characters.
// - .../messaging/sending-messages-using-incoming-webhooks: a webhook cannot set the
//   channel, user name or icon.
// - .../messaging/formatting-message-text: in mrkdwn, `&`, `<` and `>` are control
//   characters, escaped as `&amp;`, `&lt;` and `&gt;`; `<https://url|label>` is a link,
//   and `<!here>` or `@here` can ping a channel.
// validatePayload takes only what this poster sends: header, section and context blocks
// of mrkdwn text, a plain_text header, and https links.
export const MAX_BLOCKS = 50;
const MAX_HEADER_CHARS = 150;
const MAX_TEXT_OBJECT_CHARS = 3000;
const MAX_FIELDS = 10;
const MAX_FIELD_CHARS = 2000;
const MAX_CONTEXT_ELEMENTS = 10;
const MAX_FALLBACK_CHARS = 4000;

const SURROGATE_HIGH_AT_END = /[\uD800-\uDBFF]$/u;

interface MrkdwnText {
  readonly type: 'mrkdwn';
  readonly text: string;
  readonly verbatim: true;
}

export type Block =
  | {
      readonly type: 'header';
      readonly text: { readonly type: 'plain_text'; readonly text: string; readonly emoji: true };
    }
  | { readonly type: 'section'; readonly text: MrkdwnText }
  | { readonly type: 'section'; readonly fields: readonly MrkdwnText[] }
  | { readonly type: 'context'; readonly elements: readonly MrkdwnText[] };

export interface SlackPayload {
  /** The notification's text, and what clients that show no blocks show. */
  readonly text: string;
  readonly blocks: readonly Block[];
  readonly unfurl_links: false;
  readonly unfurl_media: false;
}

/**
 * A header block's plain text: one line, cut to fit. Slack shows plain text as it is, so
 * it neither formats, links nor pings, and needs no escaping.
 */
export function header(text: string): Block {
  const line = oneLine(text);
  const fits =
    line.length <= MAX_HEADER_CHARS
      ? line
      : `${line.slice(0, MAX_HEADER_CHARS - 1).replace(SURROGATE_HIGH_AT_END, '')}…`;
  return { type: 'header', text: { type: 'plain_text', text: fits, emoji: true } };
}

/** A mrkdwn text in which Slack links, pings and formats only what the mrkdwn says. */
function mrkdwn(text: string): MrkdwnText {
  return { type: 'mrkdwn', text, verbatim: true };
}

export function section(text: string): Block {
  return { type: 'section', text: mrkdwn(text) };
}

/** Short texts that Slack shows in two columns. */
export function fields(texts: readonly string[]): Block {
  return { type: 'section', fields: texts.map((text) => mrkdwn(text)) };
}

export function context(text: string): Block {
  return { type: 'context', elements: [mrkdwn(text)] };
}

/** What ends a text cut to fit Slack's limits. */
export const TRUNCATED = '… (truncated)';

const OPEN_LINK_AT_END = /<[^>]*$/u;
const PART_ENTITY_AT_END = /&[a-z]*$/u;
const LINK = /^https:\/\/[^\s<>|]+(?:\|[^<>]+)?$/u;
// One person, whom a configuration names by ID: <@U0123ABCD>.
const MENTION = new RegExp(`^@${PERSON_ID}$`, 'u');
/** The people whom a message pings, at the end of its text. */
const PEOPLE_AT_END = new RegExp(`(?: <@${PERSON_ID}>)+$`, 'u');
const BARE_AMPERSAND = /&(?!(?:amp|lt|gt);)/u;
const PINGS = /@(?:channel|here|everyone)/iu;

/** The index of the first code span or bold text that `line` leaves open, or -1. */
function openSpanAt(line: string): number {
  let bold = -1;
  let code = -1;
  let inLink = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '<' || char === '>') {
      inLink = char === '<';
    } else if (char === '`' && !inLink) {
      code = code === -1 ? index : -1;
    } else if (char === '*' && !inLink && code === -1) {
      bold = bold === -1 ? index : -1;
    }
  }
  return bold === -1 ? code : bold;
}

/**
 * `text` cut to at most `max` characters, ending with {@link TRUNCATED}. It cuts at a
 * line break when that keeps at least half the text; otherwise it backs off out of a
 * link, an entity, a code span, bold text or a surrogate pair, so what is kept renders as
 * it was written. The people at the end of the text stay, or a long text would ping nobody.
 */
export function truncate(text: string, max: number): string {
  if (text.length <= max) {
    return text;
  }
  const people = PEOPLE_AT_END.exec(text)?.[0] ?? '';
  if (people !== '' && people.length < max / 2) {
    return `${truncate(text.slice(0, -people.length), max - people.length)}${people}`;
  }
  let kept = text.slice(0, max - TRUNCATED.length - 1);
  const lineBreak = kept.lastIndexOf('\n');
  if (lineBreak >= kept.length / 2) {
    return `${kept.slice(0, lineBreak)}\n${TRUNCATED}`;
  }
  kept = kept
    .replace(SURROGATE_HIGH_AT_END, '')
    .replace(OPEN_LINK_AT_END, '')
    .replace(PART_ENTITY_AT_END, '');
  const lineStart = kept.lastIndexOf('\n') + 1;
  const open = openSpanAt(kept.slice(lineStart));
  if (open !== -1) {
    kept = kept.slice(0, lineStart + open);
  }
  return `${kept.trimEnd()}${TRUNCATED}`;
}

type JsonObject = Readonly<Record<string, unknown>>;

function invalid(path: string, problem: string): never {
  throw new SlackFormatError(`The Slack message is not valid Block Kit: ${path} ${problem}.`);
}

function objectAt(value: unknown, path: string, keys: readonly string[]): JsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return invalid(path, 'is not an object');
  }
  const unknown = Object.keys(value).filter((key) => !keys.includes(key));
  if (unknown.length > 0) {
    invalid(path, `has ${unknown.join(', ')}, which this poster does not send`);
  }
  return value as JsonObject;
}

function listAt(value: unknown, path: string, max: number): readonly unknown[] {
  if (!Array.isArray(value) || value.length === 0) {
    return invalid(path, 'is not a list with at least one item');
  }
  if (value.length > max) {
    invalid(path, `has ${value.length} items, and Slack takes at most ${max}`);
  }
  return value;
}

function stringAt(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    return invalid(path, 'is not text, or is empty');
  }
  return value;
}

/** Checks mrkdwn's control characters. The error never repeats the text: it can be private. */
function checkMrkdwn(text: string, path: string): void {
  const outsideLinks = text.replaceAll(/<([^<>]*)>/gu, (_match, inside: string) => {
    if (!LINK.test(inside) && !MENTION.test(inside)) {
      invalid(path, 'has a <…> that is neither an https link nor a person; escape < and >');
    }
    return '';
  });
  if (/[<>]/u.test(outsideLinks)) {
    invalid(path, 'has a < or > outside a link; escape it as &lt; or &gt;');
  }
  if (BARE_AMPERSAND.test(text)) {
    invalid(path, 'has an & that is not &amp;, &lt; or &gt;; escape it as &amp;');
  }
  if (PINGS.test(text)) {
    invalid(path, 'has @channel, @here or @everyone, which pings; use escapeMrkdwn');
  }
}

function mrkdwnAt(value: unknown, path: string, max: number): MrkdwnText {
  const object = objectAt(value, path, ['type', 'text', 'verbatim']);
  if (object['type'] !== 'mrkdwn') {
    invalid(`${path}.type`, 'is not "mrkdwn"');
  }
  if (object['verbatim'] !== true) {
    invalid(`${path}.verbatim`, 'is not true, so Slack could turn plain text into links');
  }
  const text = stringAt(object['text'], `${path}.text`);
  checkMrkdwn(text, `${path}.text`);
  return mrkdwn(truncate(text, max));
}

function headerAt(block: JsonObject, path: string): Block {
  const text = objectAt(block['text'], `${path}.text`, ['type', 'text', 'emoji']);
  if (text['type'] !== 'plain_text') {
    invalid(`${path}.text.type`, 'is not "plain_text"');
  }
  if (text['emoji'] !== true) {
    invalid(`${path}.text.emoji`, 'is not true');
  }
  const plain = stringAt(text['text'], `${path}.text.text`);
  if (/[\n\r]/u.test(plain)) {
    invalid(`${path}.text.text`, 'has a line break; a header is one line');
  }
  return {
    type: 'header',
    text: { type: 'plain_text', text: truncate(plain, MAX_HEADER_CHARS), emoji: true },
  };
}

function sectionAt(block: JsonObject, path: string): Block {
  const hasText = 'text' in block;
  if (hasText === 'fields' in block) {
    invalid(path, hasText ? 'has both text and fields' : 'has neither text nor fields');
  }
  if (hasText) {
    return {
      type: 'section',
      text: mrkdwnAt(block['text'], `${path}.text`, MAX_TEXT_OBJECT_CHARS),
    };
  }
  const items = listAt(block['fields'], `${path}.fields`, MAX_FIELDS);
  return {
    type: 'section',
    fields: items.map((field, index) =>
      mrkdwnAt(field, `${path}.fields[${index}]`, MAX_FIELD_CHARS),
    ),
  };
}

function contextAt(block: JsonObject, path: string): Block {
  const elements = listAt(block['elements'], `${path}.elements`, MAX_CONTEXT_ELEMENTS);
  return {
    type: 'context',
    elements: elements.map((element, index) =>
      mrkdwnAt(element, `${path}.elements[${index}]`, MAX_TEXT_OBJECT_CHARS),
    ),
  };
}

function blockAt(value: unknown, path: string): Block {
  const { type } = objectAt(value, path, ['type', 'text', 'fields', 'elements']);
  switch (type) {
    case 'header': {
      return headerAt(objectAt(value, path, ['type', 'text']), path);
    }
    case 'section': {
      return sectionAt(objectAt(value, path, ['type', 'text', 'fields']), path);
    }
    case 'context': {
      return contextAt(objectAt(value, path, ['type', 'elements']), path);
    }
    default: {
      return invalid(`${path}.type`, 'is not header, section or context');
    }
  }
}

/**
 * The payload as this poster sends it: Block Kit that Slack takes from an incoming
 * webhook and renders as written. A text over Slack's limit is cut, ending with
 * {@link TRUNCATED}; anything else Slack would refuse or render wrong (an unknown block
 * or key, too many blocks, fields or elements, an empty text, an unescaped `&`, `<` or
 * `>`, a link that is not https, a ping) throws a {@link SlackFormatError}.
 */
export function validatePayload(payload: unknown): SlackPayload {
  const message = objectAt(payload, 'the payload', [
    'text',
    'blocks',
    'unfurl_links',
    'unfurl_media',
  ]);
  const text = stringAt(message['text'], 'text');
  checkMrkdwn(text, 'text');
  for (const key of ['unfurl_links', 'unfurl_media']) {
    if (message[key] !== false) {
      invalid(key, 'is not false, so Slack could add a preview of a link');
    }
  }
  const blocks = listAt(message['blocks'], 'blocks', MAX_BLOCKS);
  return {
    text: truncate(text, MAX_FALLBACK_CHARS),
    blocks: blocks.map((block, index) => blockAt(block, `blocks[${index}]`)),
    unfurl_links: false,
    unfurl_media: false,
  };
}
