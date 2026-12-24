import { optionalText, readCount } from '#slack-notify/common';
import { type PartResult, type PartType, stopped } from '#slack-notify/part';
import { refusePublic } from '#slack-notify/part-fields';
import {
  counted,
  failure,
  notScanned,
  ONLY_COUNTS,
  SEE_LOG,
  stopsText,
} from '#slack-notify/parts/shared';
import { plural } from '#slack-notify/text';

const AFTER_COUNT =
  'It had counted the findings, but its upload to code scanning may not have finished, so the ' +
  'alerts there may not be up to date.';

function incomplete(total: number | null, why: string): PartResult {
  const known = total === null ? '' : ` It counted ${plural(total, 'finding', 'findings')} in all.`;
  return {
    produced: false,
    phrases: [failure('a gitleaks scan that did not complete')],
    lines: [`:x: ${why}${known} ${SEE_LOG}`],
    findings: [],
    lists: [],
  };
}

/** `fresh` are the findings that nobody accepted, or null when the repository accepts none. */
function state(total: number, fresh: number | null, emoji: string): string {
  if (total === 0) {
    return ':white_check_mark: No finding in the history.';
  }
  const findings = `${plural(total, 'finding', 'findings')} in the history`;
  if (fresh === null) {
    return `${emoji} ${findings} to review.`;
  }
  return fresh === 0
    ? `:white_check_mark: ${findings}, all accepted.`
    : `${emoji} ${findings}: ${fresh} new to review, ${total - fresh} accepted.`;
}

/**
 * The findings of gitleaks in the git history. They are not verified, so they are a notice unless
 * `level` is `alert`. With `new`, the accepted ones are counted and give no reason to post.
 */
export const gitleaks: PartType = {
  keys: ['count', 'new', 'level', 'after-count'],
  evaluate: (part, { scope }) => {
    refusePublic(part, ONLY_COUNTS);
    part.at('count').filled();
    const total = readCount(scope, part, 'count');
    const accepts = part.maybe('new') !== null;
    const fresh = accepts ? readCount(scope, part, 'new') : null;
    const level = part.maybe('level')?.oneOf(['alert', 'notice']) ?? 'notice';
    const afterCount = optionalText(scope, part, 'after-count') ?? AFTER_COUNT;
    const stops = stopped(part, scope);
    if (total === null || (accepts && fresh === null)) {
      return incomplete(total, notScanned(stops));
    }
    if (fresh !== null && fresh > total) {
      return incomplete(total, `It counted ${plural(fresh, 'new finding', 'new findings')}.`);
    }
    const found = accepts
      ? counted(
          level,
          fresh ?? 0,
          'new gitleaks finding to review',
          'new gitleaks findings to review',
        )
      : counted(level, total, 'gitleaks finding to review', 'gitleaks findings to review');
    const line = state(total, fresh, level === 'alert' ? ':rotating_light:' : ':mag:');
    const passed = stops.length === 0;
    return {
      produced: true,
      phrases: passed
        ? found
        : [...found, failure('a gitleaks job that did not finish after its count')],
      lines: passed ? [line] : [`:x: ${stopsText(stops)} ${afterCount}`, line],
      findings: [],
      lists: [],
    };
  },
};
