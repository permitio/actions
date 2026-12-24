// The small JSON report of a check:
// {"result": "found", "reason": "…", "failing": 3, "lines": ["…"]}
// Every key but `result` is optional, and the counts can have any name. A report that cannot be
// used never stops the post, because the message has to say so.
import { optional } from '#slack-notify/common';
import type { MessageContext } from '#slack-notify/message';
import { attempt, Shape } from '#slack-notify/shape';
import { codeSpan, cutLine, escapeMrkdwn } from '#slack-notify/text';

const MAX_CHARS = 300;
/** Room for a package with the fix of each of its advisories. */
const LINE_MAX_CHARS = 1000;
const CODE = /`([^`]*[^`\s][^`]*)`/u;

/** `complete`: the check ran to its end, and its counts say whether it found something. */
export type Word = 'passed' | 'found' | 'complete';

const WORDS: ReadonlyMap<string, Word> = new Map<string, Word>([
  ['0', 'passed'],
  ['pass', 'passed'],
  ['passed', 'passed'],
  ['success', 'passed'],
  ['1', 'found'],
  ['fail', 'found'],
  ['failure', 'found'],
  ['found', 'found'],
  ['true', 'complete'],
]);

/** What an exit code or a result of a check means; null for one that is no result. */
export function wordOf(result: string): Word | null {
  return WORDS.get(result) ?? null;
}

export type CheckReport =
  | {
      readonly state: 'read';
      readonly result: string;
      /** Why the check is not complete, as mrkdwn. */
      readonly reason: string | null;
      readonly counts: ReadonlyMap<string, number>;
      /** mrkdwn. */
      readonly lines: readonly string[];
    }
  | {
      readonly state: 'none';
      /** As mrkdwn that follows "No result: ". */
      readonly why: string;
    };

function countAt(report: Shape, key: string): number {
  const value = report.at(key);
  return value.isList() ? value.items().length : value.count();
}

/** Untrusted text without the escape cutting off the spaces around it. */
function wordsOf(text: string): string {
  const inner = text.trim();
  return inner === '' ? text : text.replace(inner, () => escapeMrkdwn(inner, LINE_MAX_CHARS));
}

/** An untrusted line, in which `code` reads as it is spelled: a package, a path, a version. */
function lineOf(text: string): string {
  return cutLine(text, LINE_MAX_CHARS)
    .split(CODE)
    .map((part, index) => (index % 2 === 0 ? wordsOf(part) : codeSpan(part, LINE_MAX_CHARS)))
    .join('');
}

function parse(raw: string, keys: readonly string[]): CheckReport {
  const report = Shape.parse(raw, 'the report');
  const result = report.at('result').filled();
  const word = wordOf(result);
  const exitCode = report.maybe('exit_code')?.count() ?? null;
  if (exitCode !== null && wordOf(String(exitCode)) !== word) {
    report.fail('has an exit code that does not match its result');
  }
  // The first line: a reason can be the whole output of a tool.
  const [reason = ''] = (report.maybe('reason')?.text() ?? '').trim().split('\n', 1);
  const lines = report.maybe('lines')?.items() ?? [];
  return {
    state: 'read',
    result,
    reason: reason === '' ? null : codeSpan(reason, MAX_CHARS),
    // A check that did not run has nothing to count.
    counts: new Map(word === null ? [] : keys.map((key) => [key, countAt(report, key)])),
    lines: lines.map((line) => lineOf(line.filled())),
  };
}

function parseOrWhy(raw: string, keys: readonly string[]): CheckReport {
  const result = attempt(() => parse(raw, keys));
  return 'why' in result
    ? { state: 'none', why: escapeMrkdwn(result.why, MAX_CHARS) }
    : result.value;
}

const NO_REPORT: CheckReport = { state: 'none', why: 'the check wrote no report' };

/**
 * The report in the `report` option (a text, such as an output) or in the `file` option (a path),
 * with the counts in `keys`: numbers, or lists that are counted. Null without either option.
 */
export function readCheckReport(
  part: Shape,
  { scope, readFile }: MessageContext,
  keys: readonly string[],
): CheckReport | null {
  if (part.maybe('report') !== null) {
    const raw = optional(scope, part, 'report');
    return raw === null ? NO_REPORT : parseOrWhy(raw, keys);
  }
  if (part.maybe('file') === null) {
    return null;
  }
  const file = readFile(optional(scope, part, 'file') ?? part.at('file').fail('is empty'));
  switch (file.state) {
    case 'read': {
      return file.content.trim() === '' ? NO_REPORT : parseOrWhy(file.content, keys);
    }
    case 'missing': {
      return NO_REPORT;
    }
    case 'unreadable': {
      return { state: 'none', why: `the report could not be read, because ${file.why}` };
    }
  }
}
