import { parseHttps } from '#slack-notify/run';
import { escapeMrkdwn } from '#slack-notify/text';

const MAX_URL_CHARS = 500;
/** Slack splits a link at `|`, so a label shows this in its place. */
const PIPE_LOOKALIKE = '\u2502';

/** An https URL in the form that Slack takes in a link, or null when it is not a safe one. */
function linkTarget(raw: string): string | null {
  const url = parseHttps(raw);
  if (url === null || url.username !== '' || url.password !== '') {
    return null;
  }
  const target = url.href
    .replaceAll('&', '&amp;')
    .replaceAll('|', '%7C')
    .replaceAll('\\', '%5C')
    .replaceAll('@', '%40')
    .replaceAll('<', '%3C')
    .replaceAll('>', '%3E');
  return target.length > MAX_URL_CHARS ? null : target;
}

/** A link with a label that is mrkdwn already; the label alone when the URL is not a safe one. */
export function linkTo(url: string, label: string): string {
  const target = linkTarget(url);
  return target === null || label.trim() === ''
    ? label
    : `<${target}|${label.replaceAll('|', PIPE_LOOKALIKE)}>`;
}

/** A link whose label is untrusted text. */
export function link(url: string, label: string, maxChars?: number): string {
  return linkTo(url, escapeMrkdwn(label, maxChars));
}
