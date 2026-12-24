// Untrusted text (package names, branches, commit titles) goes through this module before Slack.

const VALUE_MAX_CHARS = 100;

const WHITESPACE_CONTROLS = /[\t\n\v\f\r\u0085\u2028\u2029]+/gu;
const INVISIBLE_CHARS = /[\p{Cc}\p{Cf}]/gu;
/**
 * What Slack can read as formatting. `_` and `~` format only at the start and at the end of a word,
 * so they stay in `my_file.py` and `1.0~rc1`, but not in the code of an emoji.
 */
const MRKDWN_FORMATTING = /[`*]|(?<![a-z0-9])[_~]|[_~](?![a-z0-9])|(?<=:[\w+-]*)_(?=[\w+-]*:)/giu;
const BACKTICK_LOOKALIKE = '\u2019';
const MRKDWN_LOOKALIKES: Readonly<Record<string, string>> = {
  '`': BACKTICK_LOOKALIKE,
  '*': '\u2217',
  _: '\uFF3F',
  '~': '\uFF5E',
};
const BROADCAST = /@(channel|here|everyone)/giu;

/** Untrusted text on one line, with control and format characters dropped. */
export function oneLine(value: string): string {
  return value
    .toWellFormed()
    .replaceAll(WHITESPACE_CONTROLS, ' ')
    .replaceAll(INVISIBLE_CHARS, '')
    .trim();
}

/** Untrusted text as one part of the path of a URL, also with a half of a surrogate pair in it. */
export function urlPart(value: string): string {
  return encodeURIComponent(value.toWellFormed());
}

/** {@link oneLine}, cut at `maxChars` characters as a reader counts them. */
export function cutLine(value: string, maxChars: number): string {
  const visible = oneLine(value);
  const chars = [...visible];
  return chars.length > maxChars ? `${chars.slice(0, maxChars).join('')}…` : visible;
}

/** `text` with a zero-width space after the `@` of `@channel`, `@here` and `@everyone`. */
export function withoutBroadcast(text: string): string {
  return text.replaceAll(BROADCAST, '@\u200B$1');
}

/**
 * Untrusted text, cut at `maxChars` and kept on one line, that can neither ping nor link:
 * - line breaks and tabs become one space, so the text cannot start a line of its own;
 * - other control and format characters (bidi overrides, zero-width) are dropped;
 * - the text is cut at `maxChars` before escaping;
 * - `&`, `<` and `>` become entities, so `<!channel>` and `<url|label>` neither ping
 *   nor link;
 * - {@link withoutBroadcast} takes the pings of a whole channel away.
 */
function inertText(value: string, maxChars: number): string {
  return withoutBroadcast(
    cutLine(value, maxChars)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;'),
  );
}

/**
 * Makes untrusted text inert in Slack mrkdwn: {@link inertText}, and what could format the text
 * becomes a lookalike.
 */
export function escapeMrkdwn(value: string, maxChars = VALUE_MAX_CHARS): string {
  return inertText(value, maxChars).replaceAll(
    MRKDWN_FORMATTING,
    (char) => MRKDWN_LOOKALIKES[char] ?? char,
  );
}

/**
 * Untrusted text as an inline code span: {@link inertText}, and each backtick, which
 * would close the span, becomes a lookalike. Slack does not format the text of a code
 * span, so `_`, `*` and `~` stay as they are: `typing_extensions` reads as it is spelled.
 */
export function codeSpan(value: string, maxChars = VALUE_MAX_CHARS): string {
  return `\`${inertText(value, maxChars).replaceAll('`', BACKTICK_LOOKALIKE)}\``;
}

/** `mrkdwn` in italics, unless it has a `_`, at which Slack would end them. */
export function italic(mrkdwn: string): string {
  return mrkdwn.includes('_') ? mrkdwn : `_${mrkdwn}_`;
}

export function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}
