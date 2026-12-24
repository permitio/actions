import assert from 'node:assert/strict';

import { type Given, messageContext } from '#slack-notify-test/fakes';
import type { Level, List } from '#slack-notify/message';
import { joinPhrases, levelOf } from '#slack-notify/part';
import { readParts } from '#slack-notify/part-fields';
import { PARTS } from '#slack-notify/parts';
import { isComplete } from '#slack-notify/scan/gaps';
import { Shape } from '#slack-notify/shape';

export interface Said {
  readonly level: Level;
  /** Why the message is an alert or a notice. */
  readonly why: string;
  readonly complete: boolean;
  readonly produced: boolean | null;
  readonly lines: readonly string[];
  readonly lists: readonly List[];
}

/** What a part of `octo/example` with these options adds to a message. */
export function evaluate(options: Readonly<Record<string, unknown>>, given: Given = {}): Said {
  const config = new Shape([{ title: 'Demo', ...options }], 'parts');
  const parts = readParts(config, PARTS, messageContext(given));
  const [part] = parts;
  assert.ok(part);
  const { phrases, produced, lines, lists } = part.result;
  return {
    level: levelOf(phrases),
    why: joinPhrases(phrases),
    complete: isComplete(parts),
    produced,
    lines,
    lists,
  };
}

/** The `needs` input of a workflow with one job, `scan`. */
export function scanJob(result: string, outputs: Readonly<Record<string, string>> = {}): unknown {
  return { scan: { result, outputs } };
}
