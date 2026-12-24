import { FORMATS } from '#slack-notify/formats';
import type { PartType } from '#slack-notify/part';
import { check } from '#slack-notify/parts/check';
import { dependabotQueue } from '#slack-notify/parts/dependabot-queue';
import { gitleaks } from '#slack-notify/parts/gitleaks';
import { job } from '#slack-notify/parts/job';
import { lastRun } from '#slack-notify/parts/last-run';
import { reportPart } from '#slack-notify/parts/report';
import { trufflehog } from '#slack-notify/parts/trufflehog';
import { waivers } from '#slack-notify/parts/waivers';

/** The values of the `type` option of a part. */
export const PARTS: Readonly<Record<string, PartType>> = {
  check,
  'dependabot-queue': dependabotQueue,
  gitleaks,
  job,
  'last-run': lastRun,
  report: reportPart(FORMATS),
  trufflehog,
  waivers,
};
