// Only a validated Slack webhook receives a payload. The URL is the credential, so it never
// reaches a log message.
import { type SlackPayload, validatePayload } from '#slack-notify/blocks';
import { RefusedError, SlackPostError, WebhookError } from '#slack-notify/errors';

const SLACK_TIMEOUT_MS = 10_000;
const SLACK_ATTEMPTS = 3;
const SLACK_RETRY_DELAY_MS = 2000;
// The longest a 429's Retry-After makes the next attempt wait.
const SLACK_MAX_RETRY_AFTER_MS = 30_000;
const SLACK_WEBHOOK = /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9_/-]+$/u;
// Slack answers a refused post with a short code such as `invalid_token`. Any other body
// (a proxy's error page) could echo the request URL, which is the credential.
const SLACK_ERROR_CODE = /^[a-z_]{1,64}$/u;
// What an incoming webhook answers to a message that it took.
const SLACK_OK = 'ok';
// These refusals are about the webhook: it, its channel or its workspace is gone or restricted.
// Slack refuses a message it cannot take with a 400.
const WEBHOOK_REFUSAL_STATUSES: ReadonlySet<number> = new Set([401, 403, 404, 410]);
const WEBHOOK_REFUSAL_CODE = 'no_service_id';
const CHECK_WEBHOOK = 'Check the secret that the webhook-url input gets.';

/**
 * Only `https://hooks.slack.com/services/...` with no user, port, query or fragment, so a
 * wrong secret cannot send the message anywhere else.
 */
export function parseWebhookUrl(raw: string): URL | null {
  return SLACK_WEBHOOK.test(raw) ? new URL(raw) : null;
}

export interface PostOptions {
  readonly fetch: (url: URL, init: RequestInit) => Promise<Response>;
  readonly sleep: (ms: number) => Promise<void>;
  readonly timeoutMs?: number;
}

/** Null for a body that breaks off. */
async function bodyOf(response: Response): Promise<string | null> {
  try {
    return (await response.text()).trim();
  } catch {
    return null;
  }
}

/** The error's name and code only: an error's message or cause can hold the URL. */
function describeError(error: unknown): string {
  if (!(error instanceof Error)) {
    return typeof error;
  }
  const cause: unknown = error.cause;
  const code =
    typeof cause === 'object' && cause !== null && 'code' in cause && typeof cause.code === 'string'
      ? cause.code
      : null;
  return code === null ? error.name : `${error.name} (${code})`;
}

/** A 429's Retry-After in seconds, as milliseconds up to the cap; null for any other form. */
function retryAfterMs(response: Response): number | null {
  const value = response.headers.get('retry-after')?.trim() ?? '';
  return /^\d+$/u.test(value) ? Math.min(Number(value) * 1000, SLACK_MAX_RETRY_AFTER_MS) : null;
}

/**
 * Posts the payload, once {@link validatePayload} has checked it and cut any text over
 * Slack's limits. A 429, a 5xx, a network error and a timeout are tried again, up
 * to three attempts, waiting 2 s then 4 s, or as long as a 429's Retry-After asks (up to
 * 30 s); any other answer that is not a 2xx with `ok` fails at once. Slack may have taken a
 * post it answered too late, so a timeout's retry can post the message twice.
 */
export async function postToSlack(
  webhook: URL,
  payload: SlackPayload,
  options: PostOptions,
): Promise<void> {
  const body = JSON.stringify(validatePayload(payload));
  const timeoutMs = options.timeoutMs ?? SLACK_TIMEOUT_MS;
  let failure = '';
  let delayMs = SLACK_RETRY_DELAY_MS;
  for (let attempt = 1; attempt <= SLACK_ATTEMPTS; attempt += 1) {
    if (attempt > 1) {
      await options.sleep(delayMs);
    }
    delayMs = SLACK_RETRY_DELAY_MS * attempt;
    let response: Response;
    try {
      response = await options.fetch(webhook, {
        method: 'POST',
        // The payload must not leave hooks.slack.com.
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
        headers: { 'Content-Type': 'application/json' },
        body,
      });
    } catch (error) {
      failure =
        error instanceof Error && error.name === 'TimeoutError'
          ? `Slack did not answer within ${timeoutMs / 1000} s`
          : `the request to Slack failed: ${describeError(error)}`;
      continue;
    }
    const answered = await bodyOf(response);
    // After a 2xx that breaks off, another attempt could post the message twice.
    if (response.ok && (answered === SLACK_OK || answered === null)) {
      return;
    }
    const code = answered !== null && SLACK_ERROR_CODE.test(answered) ? answered : null;
    failure = `Slack answered ${response.status}${code === null ? '' : ` (${code})`}`;
    if (response.ok) {
      // A proxy can answer 200 with a page of its own.
      throw new WebhookError(`${failure} in place of "${SLACK_OK}". ${CHECK_WEBHOOK}`);
    }
    if (response.status === 429) {
      delayMs = retryAfterMs(response) ?? delayMs;
    } else if (response.status < 500) {
      const aboutWebhook =
        WEBHOOK_REFUSAL_STATUSES.has(response.status) || code === WEBHOOK_REFUSAL_CODE;
      throw aboutWebhook
        ? new WebhookError(`${failure}. ${CHECK_WEBHOOK}`)
        : new RefusedError(`${failure}. Slack refused the message itself, not the webhook.`);
    }
  }
  throw new SlackPostError(`${failure}, after ${SLACK_ATTEMPTS} attempts.`);
}
