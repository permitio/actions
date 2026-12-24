// The action answers each of these with its own annotation and exit code.
/* oxlint-disable max-classes-per-file */

/** An input or a report the action cannot use; the message says which. */
export class InputError extends Error {
  override name = 'InputError';
}

/** Slack did not take the message; the message never holds the webhook. */
export class SlackPostError extends Error {
  override name = 'SlackPostError';
}

/** Slack does not take this message, but can take another one. */
export class RefusedError extends SlackPostError {
  override name = 'RefusedError';
}

/** The webhook itself is wrong or gone, so no other message can reach its channel either. */
export class WebhookError extends SlackPostError {
  override name = 'WebhookError';
}

/** A payload that is not valid Block Kit; the message names where, never the text. */
export class SlackFormatError extends Error {
  override name = 'SlackFormatError';
}

/** JSON that does not have the expected shape; the message starts with the place. */
export class ShapeError extends Error {
  override name = 'ShapeError';
}
