// The parts of a message: the options that every type of part has, and the field of each part.
import { optional, optionalText, readTitle } from '#slack-notify/common';
import { withoutBold } from '#slack-notify/format';
import type { FieldGroup, MessageContext } from '#slack-notify/message';
import type { PartResult, PartType } from '#slack-notify/part';
import { status } from '#slack-notify/parts/shared';
import type { Shape } from '#slack-notify/shape';

/** The options of every type of part. */
export const PART_KEYS = [
  'type',
  'title',
  'group',
  'scope',
  'job',
  'step',
  'skip',
  'note',
  'when-found',
  'when-failed',
  'public',
] as const;

/** A part with its result. Every text is mrkdwn. */
export interface ShownPart {
  readonly type: string;
  readonly title: string;
  /** The title above the fields of a group of parts, or empty. */
  readonly group: string;
  /** Follows the title in the field, or empty. */
  readonly scope: string;
  /** Whether the `skip` option gave a reason. The part then says so and does not count. */
  readonly skipped: boolean;
  readonly result: PartResult;
  readonly whenFound: string | null;
  readonly whenFailed: string | null;
  readonly note: string | null;
}

/** For a part where `public` would change nothing, but could seem to show or to hide something. */
export function refusePublic(part: Shape, why: string): void {
  part.maybe('public')?.fail(`does not apply: ${why}`);
}

function readPart(
  part: Shape,
  types: Readonly<Record<string, PartType>>,
  message: MessageContext,
): ShownPart {
  const { scope } = message;
  const type = part.at('type').oneOf(Object.keys(types));
  const partType = types[type] ?? part.at('type').fail('is not known');
  part.only([...PART_KEYS, ...partType.keys]);
  const skip = optional(scope, part, 'skip');
  if (skip === 'true' || skip === 'false') {
    part.at('skip').fail('is a flag, and not the reason of a skip');
  }
  const why = skip === null ? null : optionalText(scope, part, 'skip');
  return {
    type,
    title: readTitle(scope, part),
    group: withoutBold(optionalText(scope, part, 'group') ?? ''),
    scope: withoutBold(optionalText(scope, part, 'scope') ?? ''),
    skipped: why !== null,
    result:
      why === null
        ? partType.evaluate(part, message)
        : status([], [`:fast_forward: Skipped: ${why}`]),
    whenFound: optionalText(scope, part, 'when-found'),
    whenFailed: optionalText(scope, part, 'when-failed'),
    note: optionalText(scope, part, 'note'),
  };
}

/** The parts of the `parts` option, each of one of `types`. */
export function readParts(
  parts: Shape,
  types: Readonly<Record<string, PartType>>,
  message: MessageContext,
): readonly ShownPart[] {
  const items = parts.items();
  return items.length === 0
    ? parts.fail('has no part')
    : items.map((part) => readPart(part, types, message));
}

function fieldLines({ result, whenFound, whenFailed, note }: ShownPart): readonly string[] {
  const found = result.findings.length > 0 || result.phrases.some(({ failed }) => failed !== true);
  const failed = result.phrases.some((phrase) => phrase.failed === true);
  return [
    ...result.lines,
    ...(found && whenFound !== null ? [whenFound] : []),
    ...(failed && whenFailed !== null ? [whenFailed] : []),
    ...(note === null ? [] : [note]),
  ];
}

/** The field of each part, under the title of its group. A group is where its first part is. */
export function fieldGroups(parts: readonly ShownPart[]): readonly FieldGroup[] {
  const titles = [...new Set(parts.map(({ group }) => group))];
  return titles.map((title) => ({
    title,
    fields: parts
      .filter(({ group }) => group === title)
      .map((part) => ({
        title: part.scope === '' ? part.title : `${part.title} · ${part.scope}`,
        lines: fieldLines(part),
      })),
  }));
}
