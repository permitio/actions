import { optional, optionalText, readCount } from '#slack-notify/common';
import type { MessageContext } from '#slack-notify/message';
import { type PartType, type Phrase, stopped } from '#slack-notify/part';
import { refusePublic } from '#slack-notify/part-fields';
import { counted, failure, notScanned, ONLY_COUNTS, SEE_LOG } from '#slack-notify/parts/shared';
import { ended, JOB_RESULTS } from '#slack-notify/run';
import type { Shape } from '#slack-notify/shape';
import { plural } from '#slack-notify/text';

interface Said {
  readonly lines: readonly string[];
  readonly phrases: readonly Phrase[];
}

const NOTHING: Said = { lines: [], phrases: [] };

function secrets(verified: number): Said {
  const works = verified === 1 ? 'works' : 'work';
  return verified === 0
    ? NOTHING
    : {
        lines: [
          `:rotating_light: ${plural(verified, 'secret', 'secrets')} in the history still ` +
            `${works}. Revoke each one where it was issued.`,
        ],
        phrases: counted('alert', verified, 'verified secret', 'verified secrets'),
      };
}

/** Whether the message with the places of the secrets, which the scanning job posts, was posted. */
function places(part: Shape, { scope }: MessageContext, verified: number): Said {
  const option = part.maybe('locations');
  if (option === null) {
    return NOTHING;
  }
  const value = optional(scope, part, 'locations') ?? 'skipped';
  const outcome =
    JOB_RESULTS.find((known) => known === value) ??
    option.fail('does not give the result of a step');
  if (verified === 0 && (outcome === 'success' || outcome === 'skipped')) {
    return NOTHING;
  }
  if (outcome === 'success') {
    return { lines: ['Where each one is was posted before this message.'], phrases: [] };
  }
  const advice = optionalText(scope, part, 'when-not-posted') ?? '';
  return {
    lines: [
      `:x: Where the secrets are was not posted: that step ${ended(outcome)}. ${advice}`.trim(),
    ],
    phrases: [failure('a post of where the secrets are that did not succeed')],
  };
}

function candidates(part: Shape, { scope }: MessageContext): Said {
  const unverified = readCount(scope, part, 'unverified') ?? 0;
  const level = part.maybe('unverified-level')?.oneOf(['alert', 'notice']) ?? 'alert';
  const advice = optionalText(scope, part, 'when-unverified') ?? 'Run the workflow again.';
  const count = plural(unverified, 'secret candidate', 'secret candidates');
  const they = unverified === 1 ? 'it' : 'they';
  return unverified === 0
    ? NOTHING
    : {
        lines: [`:warning: ${count} could not be verified, so ${they} may still work. ${advice}`],
        phrases: [{ level, text: `${count} that TruffleHog could not verify` }],
      };
}

/** Why the scan has no full result, as mrkdwn, or null. */
function problem(part: Shape, { scope }: MessageContext, verified: number | null): string | null {
  const stops = stopped(part, scope);
  if (verified === null) {
    return notScanned(stops);
  }
  const tells = part.maybe('complete') !== null;
  const complete = optional(scope, part, 'complete') === 'true';
  // A verified secret makes the job of the scan fail, so that result says nothing about the scan.
  const unexpected = verified === 0 ? stops : stops.filter(({ result }) => result !== 'failure');
  if (unexpected.length > 0 && (verified === 0 || !complete)) {
    return notScanned(unexpected);
  }
  if (tells && !complete) {
    return 'The scan did not finish, so the history was not fully scanned.';
  }
  return part.maybe('unverified') !== null && readCount(scope, part, 'unverified') === null
    ? 'It is not known how many candidates could not be verified.'
    : null;
}

/**
 * The secrets in the git history that TruffleHog verified. Each still works, so one is an alert
 * whatever the result of the job, and none is a result only when the job passed.
 */
export const trufflehog: PartType = {
  keys: [
    'count',
    'complete',
    'unverified',
    'unverified-level',
    'when-unverified',
    'locations',
    'when-not-posted',
  ],
  evaluate: (part, message) => {
    refusePublic(part, ONLY_COUNTS);
    part.at('count').filled();
    const verified = readCount(message.scope, part, 'count');
    const why = problem(part, message, verified);
    const incomplete: Said =
      why === null
        ? NOTHING
        : {
            lines: [`:x: ${why} ${SEE_LOG}`],
            phrases: [failure('a TruffleHog scan that did not complete')],
          };
    const said = [
      secrets(verified ?? 0),
      places(part, message, verified ?? 0),
      incomplete,
      candidates(part, message),
    ];
    const lines = said.flatMap((one) => one.lines);
    return {
      produced: why === null || (verified ?? 0) > 0,
      phrases: said.flatMap((one) => one.phrases),
      lines: lines.length > 0 ? lines : [':white_check_mark: No verified secret in the history.'],
      findings: [],
      lists: [],
    };
  },
};
