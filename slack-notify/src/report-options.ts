// The options with what only the repository knows about a report.
import { optional } from '#slack-notify/common';
import type { Scope } from '#slack-notify/scope';
import type { Shape } from '#slack-notify/shape';

/** The value of an option that a report must agree with, or null when the part has none. */
export function expectation(part: Shape, scope: Scope, key: string): string | null {
  const option = part.maybe(key);
  return option === null ? null : (optional(scope, part, key) ?? option.fail('is empty'));
}

/**
 * The `exit-code` option: how the scanner ended, 0 without findings and 1 with some. Any other
 * code, or one that contradicts the report, is a scan that did not complete.
 */
export function checkExitCode(part: Shape, scope: Scope, hasFindings: boolean): void {
  const code = expectation(part, scope, 'exit-code');
  if (code !== null && code !== (hasFindings ? '1' : '0')) {
    part.at('exit-code').fail('does not agree with the report');
  }
}
