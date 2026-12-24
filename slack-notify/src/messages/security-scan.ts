// The result of a run of security scans: what each part of it says, and the findings of all.
import { COMMON_KEYS, postsClean, readFooter, readMentions } from '#slack-notify/common';
import {
  type BuildMessage,
  EMOJI,
  type List,
  type Message,
  type MessageContext,
} from '#slack-notify/message';
import { joinPhrases, levelOf, type PartType } from '#slack-notify/part';
import { fieldGroups, readParts, type ShownPart } from '#slack-notify/part-fields';
import { inForce, readAcceptList, reportAcceptList } from '#slack-notify/scan/accept-list';
import { gapsOf, otherJobs } from '#slack-notify/scan/gaps';
import {
  cleanText,
  findingLists,
  findingPhrases,
  isPublic,
  judgeAll,
  mergeParts,
  readListOptions,
  readRules,
  settle,
} from '#slack-notify/scan/judged';
import { openingOf } from '#slack-notify/scan/opening';
import { summaryOf } from '#slack-notify/scan/summary';
import type { Shape } from '#slack-notify/shape';

export const KEYS = [
  ...COMMON_KEYS,
  'title',
  'post',
  'max-findings',
  'list-by',
  'parts',
  'alert-from-without-fix',
  'notice-from',
  'accept',
  'accepted',
];

/** Whether no scan gave a result. Then the run says nothing, whatever else its parts show. */
function isEmpty(parts: readonly ShownPart[]): boolean {
  return (
    parts.every(({ result }) => result.produced !== true) &&
    parts.some(({ result, skipped }) => skipped || result.produced === false)
  );
}

/**
 * Whether every scan has a full result. A job that failed can have one: an entry of the accept list
 * that matches nothing is a reason to fail. A part that was skipped lacks findings only when it
 * reads a report.
 */
function hasEveryScan(parts: readonly ShownPart[]): boolean {
  return parts.every(({ type, result: { produced, phrases }, skipped }) =>
    skipped
      ? type !== 'report'
      : produced === null ||
        (produced && phrases.every(({ failed, unlessFound }) => !failed || unlessFound)),
  );
}

/** The lists of the parts that may be read by everybody. */
function publicLists(parts: readonly ShownPart[], options: Shape): readonly List[] {
  const configs = options.items();
  return parts.flatMap(({ result }, index) => (isPublic(configs[index]) ? result.lists : []));
}

function build(
  config: Shape,
  message: MessageContext,
  types: Readonly<Record<string, PartType>>,
): Message {
  const { scope } = message;
  config.only(KEYS);
  const rules = readRules(config);
  const listOptions = readListOptions(config);
  const accept = readAcceptList(config, message);
  const options = config.at('parts');
  const unsettled = readParts(options, types, message);
  const problems = mergeParts(unsettled, options);
  const judged = judgeAll(problems, inForce(accept, scope.now), rules);
  const parts = unsettled.map((part) => settle(part, judged, rules));
  const others = otherJobs(config, scope.needs);
  const gaps = [
    ...gapsOf(parts, others),
    ...(accept.problem === null ? [] : ['The accept list cannot be read']),
  ];
  const accepted = reportAcceptList(accept, problems, {
    accepted: rules.accepted,
    scannedAll: hasEveryScan(unsettled) && others.length === 0,
    now: scope.now,
  });
  // The findings are said and listed where the first part that has some is.
  const place = Math.max(
    unsettled.findIndex(({ result }) => result.findings.length > 0),
    0,
  );
  const before = parts.slice(0, place);
  const after = parts.slice(place);
  const phrases = [
    ...before.flatMap(({ result }) => result.phrases),
    ...findingPhrases(judged, rules),
    ...accepted.phrases,
    ...after.flatMap(({ result }) => result.phrases),
    ...others,
  ];
  const empty = isEmpty(parts);
  const level = empty ? 'alert' : levelOf(phrases);
  const opening = openingOf(config, scope, {
    level,
    empty,
    phrases: level === 'ok' ? cleanText(judged, rules) : joinPhrases(phrases),
  });
  const emoji = `${EMOJI[level]} `;
  const groups = fieldGroups(parts);
  const mentions = readMentions(scope, config, level);
  const section = `${opening.header === null ? emoji : ''}${opening.section}`;
  const footer = readFooter(scope, config);
  // Only here, so that an error in the configuration shows in a run that finds nothing too.
  if (!postsClean(scope, config, 'findings') && level === 'ok') {
    return { kind: 'nothing', why: 'The security scan found nothing, so nothing is posted.' };
  }
  return {
    kind: 'post',
    what: 'the result of the security scan',
    level,
    complete: gaps.length === 0,
    gaps,
    content: {
      header: opening.header === null ? null : `${emoji}${opening.header}`,
      text: `${emoji}${opening.text}`,
      opening: [`${section}${mentions}`],
      groups,
      lists: [
        ...before.flatMap(({ result }) => result.lists),
        ...findingLists(judged, listOptions, scope),
        accepted.list,
        ...after.flatMap(({ result }) => result.lists),
      ].filter(({ lines }) => lines.length > 0),
      footer,
    },
    summary: summaryOf(`${emoji}${opening.section}`, groups, judged, publicLists(parts, options)),
  };
}

/** The message whose parts are of `types`. */
export function securityScanWith(types: Readonly<Record<string, PartType>>): BuildMessage {
  return (config, message) => build(config, message, types);
}
