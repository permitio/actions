// A security scan in the job summary, which everybody can read in a public repository.
import { findingLine } from '#slack-notify/finding-text';
import { toMarkdown } from '#slack-notify/markdown';
import type { FieldGroup, List } from '#slack-notify/message';
import { type Judged, openFindings } from '#slack-notify/scan/judged';

const MAX_FINDINGS = 200;

/**
 * Markdown for the job summary. It has a finding only when every part that reports it is public.
 * `lists` has the lists of public parts: a message cuts a long one, and the summary has all of it.
 */
export function summaryOf(
  opening: string,
  groups: readonly FieldGroup[],
  judged: readonly Judged[],
  lists: readonly List[],
): string {
  const open = openFindings(judged)
    .map(({ merged }) => merged)
    .filter(({ reported }) => reported.every((one) => one.public));
  const left = open.length - MAX_FINDINGS;
  const texts = [
    opening,
    ...groups.flatMap(({ title, fields }) => [
      ...(title === '' ? [] : [`*${title}*`]),
      ...fields.map((field) => [`*${field.title}*`, ...field.lines].join('\n')),
    ]),
    ...open.slice(0, MAX_FINDINGS).map((merged) => findingLine(merged)),
    ...(left > 0 ? [`…and ${left} more.`] : []),
    ...lists.flatMap(({ title, lines }) => [title, ...lines]),
  ];
  return texts.map((text) => toMarkdown(text)).join('\n\n');
}
