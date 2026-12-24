import type { BuildMessage } from '#slack-notify/message';
import { checks } from '#slack-notify/messages/checks';
import { notice } from '#slack-notify/messages/notice';
import { release } from '#slack-notify/messages/release';
import { securityScanWith } from '#slack-notify/messages/security-scan';
import { sweep } from '#slack-notify/messages/sweep';
import { verifiedSecrets } from '#slack-notify/messages/verified-secrets';
import { PARTS } from '#slack-notify/parts';

/** The values of the `message` input. */
export const MESSAGES: Readonly<Record<string, BuildMessage>> = {
  checks,
  notice,
  release,
  'security-scan': securityScanWith(PARTS),
  sweep,
  'verified-secrets': verifiedSecrets,
};
