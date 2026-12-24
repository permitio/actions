// A check that says itself how it ended: whether a schema drifted, how many findings a gate has,
// which tags nobody released. It says so in outputs or in a small report.
import { type CheckReport, readCheckReport, type Word, wordOf } from '#slack-notify/check-report';
import { optional, optionalText, readCountOrBlank, readTitle } from '#slack-notify/common';
import { format } from '#slack-notify/format';
import type { List } from '#slack-notify/message';
import { type PartType, type Phrase, type Stopped, stopped } from '#slack-notify/part';
import type { Scope } from '#slack-notify/scope';
import { sentence, sentences, uncapitalized } from '#slack-notify/sentence';
import type { Shape } from '#slack-notify/shape';
import { codeSpan, plural } from '#slack-notify/text';

const MAX_LINES = 10;

/** One item of the `counts` option. */
interface CountOption {
  readonly option: Shape;
  /** The name of the count in the report; null for a count of an output. */
  readonly key: string | null;
  readonly one: string;
  readonly many: string;
  readonly informational: boolean;
}

interface Count {
  readonly text: string;
  readonly count: number;
  readonly informational: boolean;
}

type Verdict =
  | { readonly state: 'passed' | 'found'; readonly counts: readonly Count[] }
  | { readonly state: 'none'; readonly why: string };

function countOptions(part: Shape, scope: Scope): readonly CountOption[] {
  const hasReport = part.maybe('report') !== null || part.maybe('file') !== null;
  return (part.maybe('counts')?.items() ?? []).map((item) => {
    const option = item.only(['count', 'key', 'one', 'many', 'informational']);
    const key = option.maybe('key')?.filled() ?? null;
    if ((key === null) === (option.maybe('count') === null)) {
      option.fail('does not have one of count and key');
    }
    if (key !== null && !hasReport) {
      option.fail('has a key, but its check has no report');
    }
    return {
      option,
      key,
      one: format(scope, option.at('one').filled()),
      many: format(scope, option.at('many').filled()),
      informational: option.maybe('informational')?.flag() ?? false,
    };
  });
}

function isProblem({ count, informational }: Count): boolean {
  return count > 0 && !informational;
}

function listed(counts: readonly Count[]): string {
  return counts.map(({ text }) => text).join(', ');
}

/** What a check that ran to its end says, compared with what it counted. */
function weigh(word: Word, counts: readonly (Count | null)[], canBeUncounted: boolean): Verdict {
  const known = counts.filter((count) => count !== null);
  const problems = known.filter((count) => isProblem(count));
  const uncounted = counts.length > 0 && problems.length === 0;
  if (word === 'found' && uncounted && canBeUncounted) {
    return { state: 'found', counts: [] };
  }
  if (known.length < counts.length) {
    return { state: 'none', why: 'the check left out a count' };
  }
  if (word === 'found' && uncounted) {
    return { state: 'none', why: 'the check found something, but counted nothing' };
  }
  if (word === 'passed' && problems.length > 0) {
    return { state: 'none', why: `the check passed, but counted ${listed(problems)}` };
  }
  return { state: word === 'found' || problems.length > 0 ? 'found' : 'passed', counts: known };
}

function judge(
  part: Shape,
  scope: Scope,
  options: readonly CountOption[],
  report: CheckReport | null,
): Verdict {
  if (report?.state === 'none') {
    return report;
  }
  const hasResult = part.maybe('result') !== null;
  if (!hasResult && report === null && options.length === 0) {
    part.fail('has none of result, report, file and counts');
  }
  const given = optional(scope, part, 'result');
  if (hasResult && given === null) {
    return { state: 'none', why: 'the check gave none' };
  }
  const result = report?.result ?? given;
  const word = result === null ? 'complete' : wordOf(result);
  if (word === null) {
    return { state: 'none', why: `the check ended with ${codeSpan(result ?? '')}` };
  }
  if (report !== null && given !== null && wordOf(given) !== word) {
    const why = `the report says ${codeSpan(report.result)}, but the check ended with`;
    return { state: 'none', why: `${why} ${codeSpan(given)}` };
  }
  const counts = options.map(({ option, key, one, many, informational }) => {
    const count =
      key === null ? readCountOrBlank(scope, option, 'count') : (report?.counts.get(key) ?? null);
    return count === null ? null : { text: plural(count, one, many), count, informational };
  });
  return weigh(word, counts, part.maybe('found') !== null);
}

interface Told {
  readonly phrases: readonly Phrase[];
  readonly lines: readonly string[];
}

/** The options that word what a check says. */
interface Words {
  readonly title: string;
  readonly level: Phrase['level'];
  readonly found: string;
  readonly passed: string;
}

const FAILED: Readonly<Record<Phrase['level'], string>> = { alert: ':x:', notice: ':warning:' };
const FOUND: Readonly<Record<Phrase['level'], string>> = {
  alert: ':rotating_light:',
  notice: ':information_source:',
};

function tellNone({ title, level }: Words, why: string, stops: readonly Stopped[]): Told {
  const how = stops.map(({ text }) => text);
  return {
    phrases: [{ level, text: `${title} gave no result`, failed: true }],
    lines: [`${FAILED[level]} ${sentences([`No result: ${why}`, ...how])}`],
  };
}

/** A job that failed is told and is no reason of its own: finding something can fail the job. */
function tellFound(words: Words, counts: readonly Count[], stops: readonly Stopped[]): Told {
  const { level, found } = words;
  const problems = listed(counts.filter((count) => isProblem(count)));
  const what = counts.length === 0 ? found : listed(counts);
  return {
    phrases: [{ level, text: problems === '' ? found : problems }],
    lines: [`${FOUND[level]} ${sentences([what, ...stops.map(({ text }) => text)])}`],
  };
}

function tellPassed(words: Words, counts: readonly Count[], stops: readonly Stopped[]): Told {
  const { title, level, passed } = words;
  const informational = counts.filter(({ count }) => count > 0);
  const what = informational.length === 0 ? [passed] : [passed, listed(informational)];
  return {
    phrases: stops.map(({ text }) => ({
      level,
      text: `${title} passed, but ${uncapitalized(text)}`,
      failed: true,
    })),
    lines: [
      `:white_check_mark: ${sentences(what)}`,
      ...stops.map(({ text }) => `${FAILED[level]} ${text}, so the run is not clean.`),
    ],
  };
}

function tellPartly({ title, level }: Words, reason: string): Told {
  return {
    phrases: [{ level, text: `${title} did not complete`, failed: true }],
    lines: [`${FAILED[level]} ${sentence(`Not complete: ${reason}`)}`],
  };
}

function readWords(part: Shape, scope: Scope): Words {
  const title = readTitle(scope, part);
  return {
    title,
    level: part.maybe('level')?.oneOf(['alert', 'notice']) ?? 'alert',
    found: optionalText(scope, part, 'found') ?? `${title} found a problem`,
    passed: optionalText(scope, part, 'passed') ?? 'Passed',
  };
}

function tell(part: Shape, scope: Scope, report: CheckReport | null, verdict: Verdict): Told {
  const words = readWords(part, scope);
  const stops = stopped(part, scope);
  const reason =
    (report?.state === 'read' ? report.reason : null) ?? optionalText(scope, part, 'reason');
  if (verdict.state === 'none') {
    const why = report?.state === 'none' ? report.why : (reason ?? verdict.why);
    return tellNone(words, why, stops);
  }
  const told = (verdict.state === 'found' ? tellFound : tellPassed)(words, verdict.counts, stops);
  const partly = reason === null ? null : tellPartly(words, reason);
  return {
    phrases: [...told.phrases, ...(partly?.phrases ?? [])],
    lines: [...told.lines, ...(partly?.lines ?? [])],
  };
}

function lists(title: string, report: CheckReport | null): readonly List[] {
  return report?.state === 'read' && report.lines.length > 0
    ? [{ title: `*${title}*`, lines: report.lines.map((line) => `• ${line}`), max: MAX_LINES }]
    : [];
}

export const check: PartType = {
  keys: ['result', 'reason', 'report', 'file', 'counts', 'passed', 'found', 'level'],
  evaluate(part, message) {
    const { scope } = message;
    const options = countOptions(part, scope);
    const keys = options.flatMap(({ key }) => (key === null ? [] : [key]));
    const report = readCheckReport(part, message, keys);
    const verdict = judge(part, scope, options, report);
    return {
      // A check can be a scan or not, so one without a result does not say that a scan is missing.
      produced: verdict.state === 'none' ? null : true,
      ...tell(part, scope, report, verdict),
      findings: [],
      lists: lists(readTitle(scope, part), report),
    };
  },
};
