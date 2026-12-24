// The first lines of a security scan: its headline and why it is posted.
import { readPlace, readTitle } from '#slack-notify/common';
import { formatHeader } from '#slack-notify/format';
import { linkTo } from '#slack-notify/links';
import type { Level } from '#slack-notify/message';
import type { Scope } from '#slack-notify/scope';
import { uncapitalized } from '#slack-notify/sentence';
import type { Shape } from '#slack-notify/shape';

/** `Weekly scan` as `weekly scan`, and `SDK scan` as it is. */
function inSentence(title: string): string {
  return /^\p{Lu}\P{Lu}/u.test(title) ? uncapitalized(title) : title;
}

interface Opening {
  /** Plain text. */
  readonly header: string | null;
  /** What follows the emoji in a notification, and in a message without a header. */
  readonly text: string;
  readonly section: string;
}

interface Said {
  readonly level: Level;
  readonly empty: boolean;
  readonly phrases: string;
}

export function openingOf(config: Shape, scope: Scope, { level, empty, phrases }: Said): Opening {
  const title = readTitle(scope, config);
  const place = readPlace(scope, config);
  if (empty) {
    const failed = (what: string, where: string): string =>
      `Security alert: the ${inSentence(what)} of ${where} failed`;
    const why = phrases === '' ? 'every scan was skipped' : phrases;
    return {
      header: failed(formatHeader(scope, config.at('title').text()), place.text),
      text: `${failed(title, place.mrkdwn)}: ${why}.`,
      section:
        `*${linkTo(scope.run.runUrl, 'The run')} gave no result of any scan*, ` +
        `which is not a clean one: ${why}.`,
    };
  }
  if (level === 'alert') {
    return {
      header: `Security alert: ${place.text}`,
      text: `Security alert: ${title} of ${place.mrkdwn}: ${phrases}.`,
      section: `*${title}*: ${phrases}.`,
    };
  }
  const subject = `${level === 'notice' ? 'Security notice: ' : ''}${title} of ${place.mrkdwn}`;
  return {
    header: null,
    text: `${subject}: ${phrases}.`,
    section: `*${subject}*: ${phrases}.`,
  };
}
