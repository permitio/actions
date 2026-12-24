// Where the secrets of the git history are. The job that scans posts it, because the places must
// not leave that job: its log, outputs and artifacts can be public.
import {
  COMMON_KEYS,
  optional,
  optionalText,
  readCount,
  readCountOrBlank,
  readFooter,
  readMentions,
  readPlace,
} from '#slack-notify/common';
import { InputError } from '#slack-notify/errors';
import { toMarkdown } from '#slack-notify/markdown';
import {
  type BuildMessage,
  type Content,
  EMOJI,
  type List,
  type MessageContext,
} from '#slack-notify/message';
import { plain, type Scope } from '#slack-notify/scope';
import { Shape } from '#slack-notify/shape';
import { codeSpan, oneLine, plural } from '#slack-notify/text';

const KEYS = [...COMMON_KEYS, 'file', 'format', 'count', 'new-file', 'when-new', 'when-not-posted'];
const MAX_PLACES = 20;
const PLACE_MAX_CHARS = 300;
const COMMIT_CHARS = 12;
const REVOKE =
  'Revoke each one where it was issued: removing it from the code does not, as it stays in the ' +
  'history.';
const HIDDEN = '• _A place, which a dry run does not show_';
const BULLET = /^(?:•\s*|[*-]\s+)/u;
const JSON_START = /^(?:\{|\[(?:\{|$))/u;
/** The other outputs of TruffleHog and gitleaks: for people, as CSV and as JUnit XML. */
const RAW_OUTPUT = /^(?:Raw result:|Finding:|Secret:|RuleID,|<\?xml )/u;
const CHECK = 'Check each one, and revoke it where it was issued if it is a real secret.';

interface Line {
  readonly number: number;
  readonly text: string;
}

/** The lines of a file that are not blank; none when there is no file. */
function readLines(config: Shape, message: MessageContext, key: string): readonly Line[] {
  const path = optional(message.scope, config, key);
  const file = path === null ? null : message.readFile(path);
  if (file?.state === 'unreadable') {
    throw new InputError(`The file of ${config.path}.${key} is not readable: ${file.why}.`);
  }
  const content = file?.state === 'read' ? file.content : '';
  if (content.includes('\0')) {
    throw new InputError(`The file of ${config.path}.${key} is not text in UTF-8.`);
  }
  return content
    .split('\n')
    .map((text, index) => ({ number: index + 1, text: oneLine(text) }))
    .filter(({ text }) => text !== '');
}

/** Lines to post as they are. The output of a scanner holds the secrets, so it is refused. */
function readPlaces(config: Shape, message: MessageContext, key: string): readonly string[] {
  const lines = readLines(config, message, key).map(({ text }) => text);
  if (lines.some((text) => JSON_START.test(text))) {
    throw new InputError(
      `The file of ${config.path}.${key} is JSON, which can hold the secrets. It must have one ` +
        'place on each line, or be the output of TruffleHog with the format trufflehog.',
    );
  }
  if (lines.some((text) => RAW_OUTPUT.test(text))) {
    throw new InputError(
      `The file of ${config.path}.${key} is the output of a scanner, which can hold the secrets. ` +
        'It must have one place on each line.',
    );
  }
  return lines;
}

function textOf(shape: Shape | null | undefined): string {
  return shape?.isText() === true ? shape.text() : '';
}

/**
 * The place in a line of `trufflehog --json`: `AWS: src/app.ts, line 12, commit 0123456789ab`, or
 * null when the secret is not verified. It reads no other field, because some hold the secret.
 */
function placeOf({ number, text }: Line): string | null {
  const found = Shape.parse(text, `Line ${number} of the file`);
  const git = found.maybe('SourceMetadata')?.maybe('Data')?.maybe('Git');
  const line = git?.maybe('line')?.value;
  const commit = textOf(git?.maybe('commit')).slice(0, COMMIT_CHARS);
  return found.maybe('Verified')?.value === false
    ? null
    : [
        `${textOf(found.maybe('DetectorName')) || 'unknown detector'}: `,
        textOf(git?.maybe('file')) || 'unknown file',
        typeof line === 'number' && line > 0 ? `, line ${line}` : '',
        commit === '' ? ', commit unknown' : `, commit ${commit}`,
      ].join('');
}

function readVerified(config: Shape, message: MessageContext): readonly string[] {
  const format = config.maybe('format')?.oneOf(['lines', 'trufflehog']) ?? 'lines';
  config.at('file').filled();
  return format === 'lines'
    ? readPlaces(config, message, 'file')
    : readLines(config, message, 'file')
        .map((line) => placeOf(line))
        .filter((place) => place !== null);
}

/** Without a place of a verified secret, the count has to say that there is none. */
function checkCount(config: Shape, scope: Scope): void {
  if ((readCount(scope, config, 'count') ?? 0) > 0) {
    throw new InputError(
      `The scan counted verified secrets, but the file of ${config.path}.file names none.`,
    );
  }
}

/** A scan that stopped, or was skipped, gives no count. It has no place to post. */
function gapsOf(config: Shape, scope: Scope): readonly string[] {
  return config.maybe('count') === null || readCountOrBlank(scope, config, 'count') !== null
    ? []
    : ['The scan gave neither a count nor a place of a secret, so its result is not known'];
}

function list(title: string, places: readonly string[]): List {
  const lines = places.map((place) => `• ${codeSpan(place.replace(BULLET, ''), PLACE_MAX_CHARS)}`);
  return { title, lines, max: MAX_PLACES };
}

/** The content without the places: a later step can write the outputs of this one to the log. */
function withoutPlaces(content: Content): Content {
  const lists = (content.lists ?? []).map(({ lines, ...rest }) => ({
    ...rest,
    lines: lines.map(() => HIDDEN),
  }));
  return { ...content, lists };
}

export const verifiedSecrets: BuildMessage = (config, message) => {
  config.only(KEYS);
  const { scope } = message;
  const verified = readVerified(config, message);
  const fresh = readPlaces(config, message, 'new-file');
  if (verified.length === 0) {
    checkCount(config, scope);
  }
  if (verified.length + fresh.length === 0) {
    return {
      kind: 'nothing',
      why: 'The scan names no place of a secret, so nothing is posted.',
      gaps: gapsOf(config, scope),
    };
  }
  const secrets = plural(verified.length, 'secret that still works', 'secrets that still work');
  const findings = plural(fresh.length, 'new finding', 'new findings');
  const said = [
    ...(verified.length === 0 ? [] : [{ found: `TruffleHog verified ${secrets}`, advice: REVOKE }]),
    ...(fresh.length === 0
      ? []
      : [
          {
            found: `gitleaks has ${findings} in the history`,
            advice: optionalText(scope, config, 'when-new') ?? CHECK,
          },
        ]),
  ];
  const place = readPlace(scope, config);
  const onlyVerified = fresh.length === 0;
  const subject = onlyVerified ? 'verified secrets in' : 'secrets in the history of';
  const whenNotPosted = config.maybe('when-not-posted')?.filled() ?? '';
  const content: Content = {
    header: `${EMOJI.alert} Security alert: ${subject} ${place.text}`,
    text:
      `${EMOJI.alert} Security alert: ${said.map(({ found }) => found).join(', and ')}, in ` +
      `${place.mrkdwn}. ` +
      `${onlyVerified ? 'Revoke each one where it was issued.' : 'The message says what to do.'}`,
    opening: [
      said.map(({ found, advice }) => `*${found}.* ${advice}`).join('\n') +
        readMentions(scope, config, 'alert'),
    ],
    lists: [
      list(onlyVerified ? '' : '*Verified secrets*', verified),
      list('*New findings*', fresh),
    ].filter(({ lines }) => lines.length > 0),
    footer: readFooter(scope, config),
  };
  return {
    kind: 'post',
    what: `where the ${onlyVerified ? 'verified ' : ''}secrets are`,
    whenNotPosted: {
      text: oneLine(plain(scope, whenNotPosted)),
      markdown: toMarkdown(optionalText(scope, config, 'when-not-posted') ?? ''),
    },
    level: 'alert',
    complete: true,
    content,
    preview: withoutPlaces(content),
  };
};
