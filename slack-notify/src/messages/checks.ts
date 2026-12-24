// Something that should be green is not: jobs of a default branch, a gate, a drift, a coverage.
import { stateOf } from '#slack-notify/checks-state';
import {
  COMMON_KEYS,
  optionalText,
  postsClean,
  readFooter,
  readMentions,
  readPlace,
  readTitle,
} from '#slack-notify/common';
import { formatHeader, withoutBold } from '#slack-notify/format';
import { type BuildMessage, EMOJI, type Level } from '#slack-notify/message';
import { fieldGroups, readParts, refusePublic } from '#slack-notify/part-fields';
import { check } from '#slack-notify/parts/check';
import { job } from '#slack-notify/parts/job';

export const KEYS = [
  ...COMMON_KEYS,
  'title',
  'post',
  'jobs',
  'allow-skipped',
  'parts',
  'when-found',
  'when-failed',
];

// Without the types that list findings, which this message has no place for.
const TYPES = { check, job };

const WHAT: Readonly<Record<Level, string>> = {
  alert: 'the alert of the checks',
  notice: 'the notice of the checks',
  ok: 'the result of the checks',
};

export const checks: BuildMessage = (config, message) => {
  config.only(KEYS);
  const { scope } = message;
  const title = readTitle(scope, config);
  for (const part of config.maybe('parts')?.items() ?? []) {
    refusePublic(part, 'this message writes no job summary');
  }
  const parts = config.maybe('parts') === null ? [] : readParts(config.at('parts'), TYPES, message);
  const { level, how, found, failed, complete, why } = stateOf(config, scope, parts);
  const whenFound = optionalText(scope, config, 'when-found');
  const whenFailed = optionalText(scope, config, 'when-failed');
  // The option is read in every run, so that a wrong one never waits for the first problem.
  if (!postsClean(scope, config, 'problems') && level === 'ok') {
    return { kind: 'nothing', why: 'Every check passed, so there is nothing to post.' };
  }
  const place = readPlace(scope, config);
  const said = `*${title} ${how}* in ${place.mrkdwn}${why === '' ? '.' : `: ${why}`}`;
  const isAlert = level === 'alert';
  // The two can be one text, such as who owns the check.
  const advice = new Set([...(found ? [whenFound] : []), ...(failed ? [whenFailed] : [])]);
  return {
    kind: 'post',
    what: WHAT[level],
    level,
    complete,
    content: {
      header: isAlert
        ? `${EMOJI.alert} ${formatHeader(scope, config.at('title').text())} ${how}: ${place.text}`
        : null,
      text: withoutBold(`${EMOJI[level]} ${said}`),
      opening: [`${isAlert ? '' : `${EMOJI[level]} `}${said}${readMentions(scope, config, level)}`],
      groups: fieldGroups(parts),
      lists: parts.flatMap(({ result }) => result.lists),
      closing: [...advice].filter((text) => text !== null),
      footer: readFooter(scope, config),
    },
  };
};
