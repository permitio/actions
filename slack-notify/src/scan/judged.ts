// The findings of a security scan as they count: which alert, which are accepted, which are shown.
import { type AcceptEntry, covers } from '#slack-notify/accept';
import { findingLine, foundText, packageLines } from '#slack-notify/finding-text';
import {
  ALERT_FROM,
  byUrgency,
  isFrom,
  join,
  judge,
  type Merged,
  mergeFindings,
  type Rules,
  type Verdict,
} from '#slack-notify/findings';
import { linkTo } from '#slack-notify/links';
import { EMOJI, type Level, LEVELS, type List } from '#slack-notify/message';
import type { Phrase } from '#slack-notify/part';
import type { ShownPart } from '#slack-notify/part-fields';
import type { Scope } from '#slack-notify/scope';
import type { Shape } from '#slack-notify/shape';
import { plural } from '#slack-notify/text';

const RATED = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const;
const ACCEPTED = ['notice', 'count'] as const;
const LIST_BY = ['finding', 'package'] as const;
const MAX_LISTED = 10;

export interface Judged {
  readonly merged: Merged;
  readonly verdict: Verdict | 'accepted';
}

/** The options that say which findings count. */
export function readRules(config: Shape): Rules {
  return {
    alertFromWithoutFix: config.maybe('alert-from-without-fix')?.oneOf(RATED) ?? ALERT_FROM,
    noticeFrom: config.maybe('notice-from')?.oneOf(RATED) ?? 'LOW',
    accepted: config.maybe('accepted')?.oneOf(ACCEPTED) ?? 'notice',
  };
}

/** Whether what a part finds may be in the job summary, which can be public. */
export function isPublic(part: Shape | undefined): boolean {
  return part?.maybe('public')?.flag() ?? false;
}

/** The findings of all parts, each problem once. `options` has the configuration of the parts. */
export function mergeParts(parts: readonly ShownPart[], options: Shape): readonly Merged[] {
  const configs = options.items();
  return mergeFindings(
    parts.flatMap(({ result, title }, index) => {
      const everybody = isPublic(configs[index]);
      return result.findings.map((finding) => ({ finding, source: title, public: everybody }));
    }),
  );
}

/** The problems as they count. Of one that is accepted in one package, the rest still counts. */
export function judgeAll(
  problems: readonly Merged[],
  entries: readonly AcceptEntry[],
  rules: Rules,
): readonly Judged[] {
  return problems.flatMap(({ ids, reported }) => {
    const accepted = reported.filter(({ finding }) =>
      entries.some((entry) => covers(entry, finding, ids)),
    );
    const open = reported.filter((one) => !accepted.includes(one));
    const judged: Judged[] = [];
    if (open.length > 0) {
      const merged = join(open);
      judged.push({ merged, verdict: judge(merged, rules) });
    }
    if (accepted.length > 0) {
      judged.push({ merged: join(accepted), verdict: 'accepted' });
    }
    return judged;
  });
}

const LEVEL_OF: Readonly<Record<Judged['verdict'], Level>> = {
  alert: 'alert',
  notice: 'notice',
  accepted: 'notice',
  counted: 'ok',
};

/** The part with what the message knows of its findings: which alert, and which are accepted. */
export function settle(part: ShownPart, judged: readonly Judged[], rules: Rules): ShownPart {
  const { result } = part;
  const [first, ...rest] = result.lines;
  const findings = new Set(result.findings);
  if (findings.size === 0 || first === undefined) {
    return part;
  }
  const own = judged.filter(({ merged }) =>
    merged.reported.some(({ finding }) => findings.has(finding)),
  );
  const levels = own
    .filter(({ verdict }) => verdict !== 'accepted' || rules.accepted === 'notice')
    .map(({ verdict }) => LEVEL_OF[verdict]);
  const level = LEVELS.find((known) => levels.includes(known)) ?? 'ok';
  const accepted = own.filter(({ verdict }) => verdict === 'accepted').length;
  // What the part itself says of those that are not accepted.
  const left = own
    .filter(({ verdict }) => verdict !== 'accepted')
    .map(({ merged }) => join(merged.reported.filter(({ finding }) => findings.has(finding))));
  // The lines of several reports have the counts of each, which know nothing of the accept list.
  const each = result.findings.some(({ report }) => report !== undefined);
  const said = `${accepted} accepted until a date${each ? ', still counted in the lines below' : ''}.`;
  const text = [foundText(left), said].filter(Boolean).join(' ');
  return {
    ...part,
    result: {
      ...result,
      phrases: result.phrases.filter(({ unlessFound }) => !(unlessFound && level === 'alert')),
      lines: [`${EMOJI[level]} ${accepted === 0 ? first : text}`, ...rest],
      findings: openFindings(own).flatMap(({ merged }) =>
        merged.reported.map(({ finding }) => finding),
      ),
    },
  };
}

type NoticeKind = 'unfixed' | 'below' | 'unrated' | 'review';

/** Why a finding is a notice and not an alert. */
function noticeKind({ severity, reported }: Merged): NoticeKind {
  if (reported.some(({ finding }) => finding.level !== undefined)) {
    return 'review';
  }
  if (severity === 'UNKNOWN') {
    return 'unrated';
  }
  return isFrom(severity, ALERT_FROM) ? 'unfixed' : 'below';
}

export function findingPhrases(judged: readonly Judged[], rules: Rules): readonly Phrase[] {
  const of = (verdict: Judged['verdict']): readonly Merged[] =>
    judged.filter((one) => one.verdict === verdict).map(({ merged }) => merged);
  const alerts = of('alert');
  const rated = alerts.filter(({ severity }) => isFrom(severity, ALERT_FROM)).length;
  const kinds = of('notice').map((merged) => noticeKind(merged));
  const count = (kind: NoticeKind): number => kinds.filter((one) => one === kind).length;
  const phrases: readonly (readonly [Phrase['level'], number, string])[] = [
    ['alert', rated, 'HIGH/CRITICAL #'],
    ['alert', alerts.length - rated, rated === 0 ? '# to fix' : 'other # to fix'],
    ['notice', count('unfixed'), 'HIGH/CRITICAL # with no fix yet'],
    ['notice', count('below'), '# below HIGH'],
    ['notice', count('unrated'), '# that nobody rated'],
    ['notice', count('review'), '# to review'],
    ['notice', rules.accepted === 'notice' ? of('accepted').length : 0, 'accepted #'],
  ];
  return phrases
    .filter(([, number]) => number > 0)
    .map(([level, number, text]) => ({
      level,
      text: `${number} ${text.replace('#', number === 1 ? 'finding' : 'findings')}`,
    }));
}

/** What a message without a phrase says of its findings. */
export function cleanText(judged: readonly Judged[], { noticeFrom }: Rules): string {
  const count = (verdict: Judged['verdict']): number =>
    judged.filter((one) => one.verdict === verdict).length;
  const below = count('counted');
  const accepted = count('accepted');
  if (below + accepted === 0) {
    return 'nothing found';
  }
  return [
    `no ${accepted === 0 ? '' : 'open '}finding${below === 0 ? '' : ` from ${noticeFrom} up`}`,
    ...(below === 0 ? [] : [`${below} below`]),
    ...(accepted === 0 ? [] : [`${accepted} accepted`]),
  ].join(', ');
}

interface ListOptions {
  readonly max: number;
  readonly by: (typeof LIST_BY)[number];
}

/** The options that say how the findings are listed. */
export function readListOptions(config: Shape): ListOptions {
  return {
    max: config.maybe('max-findings')?.count() ?? MAX_LISTED,
    by: config.maybe('list-by')?.oneOf(LIST_BY) ?? 'finding',
  };
}

/** The findings that count: what alerts first, then the worst. */
export function openFindings(judged: readonly Judged[]): readonly Judged[] {
  return judged
    .filter(({ verdict }) => verdict === 'alert' || verdict === 'notice')
    .toSorted(
      (a, b) =>
        LEVELS.indexOf(LEVEL_OF[a.verdict]) - LEVELS.indexOf(LEVEL_OF[b.verdict]) ||
        byUrgency(a.merged, b.merged),
    );
}

/**
 * What has no severity, such as a secret, has lists of its own, so that many findings with one do
 * not cut it off.
 */
export function findingLists(
  judged: readonly Judged[],
  { max, by }: ListOptions,
  scope: Scope,
): readonly List[] {
  const open = openFindings(judged);
  const rated = open.filter(({ merged }) => merged.severity !== 'UNKNOWN');
  const others = open.filter((one) => !rated.includes(one));
  const list = (some: readonly Judged[], what: string): List => {
    const all = some.map(({ merged }) => merged);
    const lines = by === 'package' ? packageLines(all) : all.map((merged) => findingLine(merged));
    const rest = `. ${linkTo(scope.run.runUrl, 'The run')} has the reports`;
    return {
      title: `*${plural(some.length, 'finding', 'findings')}*${what}${lines.length > max ? rest : ''}`,
      lines,
      max,
    };
  };
  return [
    list(
      others.filter(({ verdict }) => verdict === 'alert'),
      ' without a severity, to fix',
    ),
    list(rated, ', worst first'),
    list(
      others.filter(({ verdict }) => verdict === 'notice'),
      ' without a severity, to review by hand',
    ),
  ];
}
