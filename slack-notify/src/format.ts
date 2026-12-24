// Texts of a configuration: `*bold*`, `_italic_`, `` `code` ``, `[label](https://…)` and
// placeholders. A value of a placeholder can hold anything and shows as it is spelled.
import { InputError } from '#slack-notify/errors';
import { linkTo } from '#slack-notify/links';
import { parseHttps } from '#slack-notify/run';
import { fill, plain, type Scope } from '#slack-notify/scope';
import { codeSpan, escapeMrkdwn, oneLine, urlPart, withoutBroadcast } from '#slack-notify/text';

/** Room for a commit message with its body, in a section that takes 3000 characters. */
const VALUE_MAX_CHARS = 2000;
const SPECIAL =
  /`(?<literal>[^`\n]+)`|\[(?<label>[^\]\n]+)\]\((?<url>(?:https:\/\/|\{)[^)\s]+)\)/gu;

/** Stands for a blank value until its line is complete. A value cannot have it. */
const BLANK = '\0';
const BETWEEN_SPACES = / (?:\0+ )+/gu;

/** `line` without its blank values, each with one of the two spaces around it. */
function withoutBlanks(line: string): string {
  return line.replaceAll(BETWEEN_SPACES, ' ').replaceAll(BLANK, '');
}

function words(scope: Scope, template: string): string {
  const escaped = template.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return fill(
    scope,
    escaped,
    (value) => escapeMrkdwn(value.replaceAll(/\s+/gu, ' '), VALUE_MAX_CHARS) || BLANK,
  );
}

/** A value that is not at the start of a URL is one part of its path. */
function fillUrl(scope: Scope, template: string): string {
  return fill(scope, template, (value, offset) =>
    offset === 0 ? value.trim() : urlPart(value.trim()),
  );
}

function code(scope: Scope, template: string): string {
  const value = plain(scope, template);
  return value.trim() === '' ? '' : codeSpan(value, VALUE_MAX_CHARS);
}

/** The https URL that `template` gives. */
export function formatUrl(scope: Scope, template: string): string {
  const url = fillUrl(scope, template);
  if (parseHttps(url) === null) {
    throw new InputError(`"${template}" does not give an https URL.`);
  }
  return url;
}

function formatLine(scope: Scope, template: string): string {
  let mrkdwn = '';
  let end = 0;
  for (const match of template.matchAll(SPECIAL)) {
    const { literal, label, url } = match.groups ?? {};
    mrkdwn += words(scope, template.slice(end, match.index));
    const special =
      literal === undefined
        ? linkTo(fillUrl(scope, url ?? ''), withoutBlanks(words(scope, label ?? '')))
        : code(scope, literal);
    mrkdwn += special || BLANK;
    end = match.index + match[0].length;
  }
  return withoutBlanks(mrkdwn + words(scope, template.slice(end)));
}

/**
 * `template` as mrkdwn. Nothing in it or in its values can ping, and only its own links link. A
 * link whose value is blank or not an https URL is its label alone, and a line that its values
 * leave blank is left out.
 */
export function format(scope: Scope, template: string): string {
  const lines = template
    .split('\n')
    .map((written) => ({ written, filled: formatLine(scope, written) }))
    .filter(({ written, filled }) => filled.trim() !== '' || written.trim() === '')
    .map(({ filled }) => filled);
  return withoutBroadcast(lines.join('\n'));
}

/** `template` with its values as they are, for the header, which Slack shows as plain text. */
export function formatHeader(scope: Scope, template: string): string {
  return oneLine(withoutBlanks(fill(scope, template, (value) => oneLine(value) || BLANK)));
}

const BOLD_OR_NOT = /`[^`\n]*`|<[^|>\n]*|\*(?<bold>[^*\s](?:[^*\n]*[^*\s])?)\*/gu;

/** mrkdwn without its bold text: a notification shows the asterisks. */
export function withoutBold(mrkdwn: string): string {
  return mrkdwn.replaceAll(BOLD_OR_NOT, (match, bold: string | undefined) => bold ?? match);
}
