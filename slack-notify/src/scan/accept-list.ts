// The findings that a repository accepts: which entries are in force, and which need somebody.
import {
  type AcceptEntry,
  acceptLine,
  acceptState,
  covers,
  readAcceptEntry,
  WARN_DAYS,
} from '#slack-notify/accept';
import { advisoryText, severityText, sourcesText } from '#slack-notify/finding-text';
import type { Merged, Rules } from '#slack-notify/findings';
import type { List, MessageContext } from '#slack-notify/message';
import type { Phrase } from '#slack-notify/part';
import { plain } from '#slack-notify/scope';
import { attempt, Shape } from '#slack-notify/shape';
import { escapeMrkdwn, italic, plural } from '#slack-notify/text';

const WHY_CHARS = 200;

interface AcceptList {
  readonly entries: readonly AcceptEntry[];
  /** Why the file with the entries cannot be read, or null. Nothing is accepted then. */
  readonly problem: string | null;
}

function readEntries(list: Shape): readonly AcceptEntry[] {
  return list.items().map((entry) => readAcceptEntry(entry));
}

/** The `accept` option: the entries, or the path of a JSON file with them. */
export function readAcceptList(config: Shape, message: MessageContext): AcceptList {
  const option = config.maybe('accept');
  if (option === null) {
    return { entries: [], problem: null };
  }
  if (option.isList()) {
    return { entries: readEntries(option), problem: null };
  }
  const file = message.readFile(plain(message.scope, option.filled()));
  if (file.state !== 'read') {
    return { entries: [], problem: file.state === 'missing' ? 'there is no file' : file.why };
  }
  const result = attempt(() => readEntries(Shape.parse(file.content, 'accept')));
  return 'why' in result
    ? { entries: [], problem: result.why }
    : { entries: result.value, problem: null };
}

/** The entries that still count. One past its last day hides nothing. */
export function inForce({ entries }: AcceptList, now: Date): readonly AcceptEntry[] {
  return entries.filter((entry) => acceptState(entry, now, WARN_DAYS) !== 'expired');
}

function entriesText(count: number): string {
  return plural(count, 'accept entry', 'accept entries');
}

function phrasesOf(broken: number, soon: number, problem: string | null): readonly Phrase[] {
  return [
    ...(problem === null
      ? []
      : [{ level: 'alert', text: 'an accept list that cannot be read' } as const]),
    ...(broken === 0
      ? []
      : [{ level: 'alert', text: `${entriesText(broken)} expired or without a finding` } as const]),
    ...(soon === 0
      ? []
      : [
          {
            level: 'notice',
            text: `${entriesText(soon)} ending within ${WARN_DAYS} days`,
          } as const,
        ]),
  ];
}

interface AcceptOptions {
  /** With `count` only the entries that end or have ended are said. */
  readonly accepted: Rules['accepted'];
  /**
   * Whether every scan has a full result: only then an entry that matches no finding is one to
   * remove.
   */
  readonly scannedAll: boolean;
  readonly now: Date;
}

/** What the entries say of the findings in `problems`, those that need somebody first. */
export function reportAcceptList(
  { entries, problem }: AcceptList,
  problems: readonly Merged[],
  { accepted: said, scannedAll, now }: AcceptOptions,
): { readonly phrases: readonly Phrase[]; readonly list: List } {
  const states = entries.map((entry) => {
    const found = problems.find(({ ids, reported }) =>
      reported.some(({ finding }) => covers(entry, finding, ids)),
    );
    const unused = found === undefined && scannedAll && said === 'notice';
    const state = acceptState(entry, now, WARN_DAYS);
    const about =
      found === undefined
        ? ''
        : ` ${italic(`(${severityText(found)} ${advisoryText(found)}; ${sourcesText(found)})`)}`;
    return {
      state: unused ? 'expired' : state,
      line: `${acceptLine(entry, now, WARN_DAYS, unused)}${about}`,
    };
  });
  const [expired, soon, accepted] = (['expired', 'ends-soon', 'accepted'] as const).map((state) =>
    states.filter((entry) => entry.state === state).map(({ line }) => line),
  );
  const why = `:x: The list cannot be read: ${escapeMrkdwn(problem ?? '', WHY_CHARS)}.`;
  return {
    phrases: phrasesOf(expired?.length ?? 0, soon?.length ?? 0, problem),
    list: {
      title: '*Accepted findings*',
      lines: [
        ...(problem === null ? [] : [why]),
        ...(expired ?? []),
        ...(soon ?? []),
        ...(said === 'notice' ? (accepted ?? []) : []),
      ],
      max: 10,
    },
  };
}
