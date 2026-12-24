// A part that reads what a scanner reported: one report, or one for each image, tag or lockfile.
import { readTitle } from '#slack-notify/common';
import type { ReportFormat } from '#slack-notify/finding';
import type { MessageContext } from '#slack-notify/message';
import {
  type PartResult,
  type PartType,
  type Phrase,
  type Stopped,
  stopped,
} from '#slack-notify/part';
import { PART_KEYS } from '#slack-notify/part-fields';
import { type Outcome, readReports } from '#slack-notify/scan/report-files';
import { reportLines } from '#slack-notify/scan/report-lines';
import { uncapitalized } from '#slack-notify/sentence';
import type { Shape } from '#slack-notify/shape';
import { escapeMrkdwn } from '#slack-notify/text';

const KEYS = ['format', 'file', 'files', 'names', 'level'] as const;
const WHY_CHARS = 200;

/** Why the result is not a full one, as a phrase. */
function problemPhrase(outcomes: readonly Outcome[], title: string): string | null {
  const problems = outcomes.filter(({ why }) => why !== null);
  const [first] = problems;
  if (outcomes.length > 1 && first !== undefined) {
    return `${problems.length} of ${outcomes.length} ${title} reports without a full result`;
  }
  if (outcomes.length === 0 || first?.why === 'missing') {
    return `no ${title} report`;
  }
  if (first === undefined) {
    return null;
  }
  return `an ${first.why} ${title} report`;
}

/** Each note once, as mrkdwn, with the names of the reports that have it. */
function notesOf(outcomes: readonly Outcome[]): readonly string[] {
  const all = outcomes.flatMap(({ name, report }) =>
    (report?.notes ?? []).map((note) => ({ note, name })),
  );
  return [...Map.groupBy(all, ({ note }) => note)].map(([note, from]) => {
    const names = from.map(({ name }) => name).filter(Boolean);
    return escapeMrkdwn(names.length === 0 ? note : `${note} (${names.join(', ')})`, WHY_CHARS);
  });
}

/**
 * Only the first job or step is a reason: the others often stopped because of it, and the field has
 * them all. A job that failed because it found something is explained by the finding.
 */
function stoppedPhrases(stops: readonly Stopped[]): readonly Phrase[] {
  const canBeExplained = stops.every(({ result }) => result === 'failure');
  return stops.slice(0, 1).map(({ text }) => ({
    level: 'alert',
    text: uncapitalized(text),
    failed: true,
    ...(canBeExplained ? { unlessFound: true } : {}),
  }));
}

function evaluate(
  part: Shape,
  message: MessageContext,
  formats: Readonly<Record<string, ReportFormat>>,
): PartResult {
  const { scope } = message;
  const name = part.at('format').oneOf(Object.keys(formats));
  const format = formats[name] ?? part.at('format').fail('is not known');
  part.only([...PART_KEYS, ...KEYS, ...format.keys]);
  const outcomes = readReports(part, format, message);
  const produced = outcomes.some(({ why, findings }) => why === null || findings.length > 0);
  const stops = stopped(part, scope);
  const title = readTitle(scope, part);
  const problem = produced || stops.length === 0 ? problemPhrase(outcomes, title) : null;
  const notes = notesOf(outcomes);
  return {
    produced,
    phrases: [
      ...stoppedPhrases(stops),
      ...(problem === null ? [] : [{ level: 'alert', text: problem, failed: true } as const]),
      ...notes.map((text) => ({ level: 'notice', text }) as const),
    ],
    lines: [
      ...reportLines(outcomes),
      ...notes.map((note) => `:information_source: ${note}.`),
      ...stops.map(({ text }) => `:x: ${text}.`),
    ],
    findings: outcomes.flatMap(({ findings }) => findings),
    lists: [],
  };
}

/** The part type that reads a report in one of `formats`. */
export function reportPart(formats: Readonly<Record<string, ReportFormat>>): PartType {
  const options = Object.values(formats).flatMap(({ keys }) => keys);
  return {
    keys: [...KEYS, ...options],
    evaluate: (part, message) => evaluate(part, message, formats),
  };
}
