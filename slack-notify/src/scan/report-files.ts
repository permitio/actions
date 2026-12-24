// The files with the reports of one part: which they are, and what each of them gave.
import { optional } from '#slack-notify/common';
import type { Finding, Report, ReportFormat } from '#slack-notify/finding';
import type { MessageContext } from '#slack-notify/message';
import { plain, type Scope } from '#slack-notify/scope';
import { attempt, Shape } from '#slack-notify/shape';

const NAME = /^\w[\w.+-]{0,99}$/u;
const NAME_PLACE = '{name}';

interface Source {
  /** Empty for the only report of a part. */
  readonly name: string;
  readonly path: string;
}

/** What one file gave: a report, or why there is none. */
export interface Outcome {
  readonly name: string;
  readonly report: Report | null;
  readonly why: 'missing' | 'unreadable' | 'incomplete' | null;
  readonly detail: string;
  readonly findings: readonly Finding[];
}

/** The names in a job's output: a JSON list, or words between spaces or commas. */
function readNames(scope: Scope, part: Shape): readonly string[] {
  const place = part.at('names');
  const value = optional(scope, part, 'names') ?? '';
  const names = value.startsWith('[')
    ? Shape.parse(value, place.path).texts()
    : value.split(/[\s,]+/u).filter(Boolean);
  return names.every((name) => NAME.test(name))
    ? names
    : place.fail('has something else than names');
}

function readSources(scope: Scope, part: Shape): readonly Source[] {
  const list = part.maybe('files');
  if (list !== null) {
    if (part.maybe('file') !== null || part.maybe('names') !== null) {
      part.fail('has files together with file or names');
    }
    const sources = list.items().map((item) => {
      const source = item.only(['name', 'file']);
      return {
        name: source.at('name').filled(),
        path: plain(scope, source.at('file').filled()),
      };
    });
    return sources.length === 0 ? list.fail('has no file') : sources;
  }
  const path = plain(scope, part.at('file').filled());
  if (part.maybe('names') === null) {
    return [{ name: '', path }];
  }
  if (!path.includes(NAME_PLACE)) {
    part.at('file').fail(`has no ${NAME_PLACE} for the names`);
  }
  return readNames(scope, part).map((name) => ({ name, path: path.replaceAll(NAME_PLACE, name) }));
}

function failed(name: string, why: 'missing' | 'unreadable', detail = ''): Outcome {
  return { name, report: null, why, detail, findings: [] };
}

type Levels = ReadonlyMap<string, NonNullable<Finding['level']>>;

const DECIDED = ['alert', 'notice'] as const;
const EVERY_PACKAGE = '*';

/**
 * The `level` option: one level for every finding, or an object with one for each package, where
 * `*` stands for the other packages. Without it the severity decides.
 */
function readLevels(part: Shape): Levels {
  const option = part.maybe('level');
  if (option === null) {
    return new Map();
  }
  return option.isObject()
    ? new Map(option.entries().map(([name, level]) => [name, level.oneOf(DECIDED)]))
    : new Map([[EVERY_PACKAGE, option.oneOf(DECIDED)]]);
}

/** The finding with the level of the option, unless the scanner decided it, and its report. */
function complete(finding: Finding, name: string, levels: Levels): Finding {
  const level = finding.level ?? levels.get(finding.package) ?? levels.get(EVERY_PACKAGE);
  return {
    ...finding,
    ...(level === undefined ? {} : { level }),
    ...(name === '' ? {} : { report: name }),
  };
}

function read(source: Source, part: Shape, format: ReportFormat, message: MessageContext): Outcome {
  const { name } = source;
  const file = message.readFile(source.path);
  if (file.state === 'missing') {
    return failed(name, 'missing');
  }
  if (file.state === 'unreadable') {
    return failed(name, 'unreadable', file.why);
  }
  const result = attempt(() => format.read(file.content, part, message.scope));
  if ('why' in result) {
    return failed(name, 'unreadable', result.why);
  }
  const report = result.value;
  return {
    name,
    report,
    why: report.incomplete === '' ? null : 'incomplete',
    detail: report.incomplete,
    findings: report.findings,
  };
}

/** What each file of a part gave, in the order of the configuration. */
export function readReports(
  part: Shape,
  format: ReportFormat,
  message: MessageContext,
): readonly Outcome[] {
  const levels = readLevels(part);
  return readSources(message.scope, part).map((source) => {
    const outcome = read(source, part, format, message);
    const findings = outcome.findings.map((finding) => complete(finding, source.name, levels));
    return { ...outcome, findings };
  });
}
