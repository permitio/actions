// Reads an invented report as a part of the type `report` does.
import assert from 'node:assert/strict';

import { scopeOf } from '#slack-notify-test/fakes';
import type { Report } from '#slack-notify/finding';
import { FORMATS } from '#slack-notify/formats';
import { Shape } from '#slack-notify/shape';

type Options = Readonly<Record<string, unknown>>;

/** `content` is the text of the report, or what it holds as JSON. */
export function readReport(format: string, content: unknown, options: Options = {}): Report {
  const reader = FORMATS[format] ?? assert.fail(`${format} is not registered`);
  const text = typeof content === 'string' ? content : JSON.stringify(content);
  return reader.read(text, new Shape(options, 'part'), scopeOf());
}

/** Asserts that `content` is refused, with an error that says `message`. */
export function assertRefused(
  format: string,
  content: unknown,
  message: string,
  options: Options = {},
): void {
  assert.throws(() => readReport(format, content, options), { name: 'ShapeError', message });
}
