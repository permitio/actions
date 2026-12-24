const ENDS_A_SENTENCE = /[.!?…]$/u;

export function capitalized(mrkdwn: string): string {
  return `${mrkdwn.slice(0, 1).toUpperCase()}${mrkdwn.slice(1)}`;
}

/** `The audit job` as `the audit job`, to follow other words. */
export function uncapitalized(mrkdwn: string): string {
  return `${mrkdwn.slice(0, 1).toLowerCase()}${mrkdwn.slice(1)}`;
}

/** mrkdwn as one sentence: with a capital and one full stop. */
export function sentence(mrkdwn: string): string {
  const text = capitalized(mrkdwn.trim());
  return ENDS_A_SENTENCE.test(text) ? text : `${text}.`;
}

export function sentences(texts: readonly string[]): string {
  return texts.map((text) => sentence(text)).join(' ');
}
