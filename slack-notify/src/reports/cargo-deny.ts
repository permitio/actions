// `cargo deny --format json check`, which writes to stderr:
// https://embarkstudios.github.io/cargo-deny/
import type { Finding, Report, ReportFormat } from '#slack-notify/finding';
import { readAdvisory } from '#slack-notify/rustsec';
import { Shape } from '#slack-notify/shape';
import { plural } from '#slack-notify/text';
import { fixFromPatched } from '#slack-notify/versions';

const CHECKS = ['advisories', 'bans', 'licenses', 'sources'] as const;
const SOLUTION = /^Solution: Upgrade to (.+?)(?: \(try |$)/u;
const NO_SOLUTION = 'Solution: No safe upgrade';

/** The lines that cargo deny writes. Cargo itself writes other text to the same place. */
function readLines(content: string): readonly Shape[] {
  return content
    .split('\n')
    .flatMap((line, index) =>
      line.startsWith('{') ? [Shape.parse(line, `report line ${index + 1}`)] : [],
    );
}

function ofType(lines: readonly Shape[], type: string): readonly Shape[] {
  return lines.filter((line) => line.at('type').value === type).map((line) => line.at('fields'));
}

/** The version that solves it, null when there is none, and nothing when that is not said. */
function fixOf(diagnostic: Shape, installed: readonly string[]): Pick<Finding, 'fix'> {
  const notes = (diagnostic.maybe('notes')?.items() ?? []).map((note) => note.text());
  const patched = notes.map((note) => SOLUTION.exec(note)?.[1]).find(Boolean);
  if (patched !== undefined) {
    return { fix: fixFromPatched(patched.replaceAll(' OR ', ' || '), installed) };
  }
  return notes.some((note) => note.startsWith(NO_SOLUTION)) ? { fix: null } : {};
}

/** The crate it is about. A crate that is there twice has a graph for each version. */
function crateOf(diagnostic: Shape): Pick<Finding, 'package' | 'installed'> {
  const crates = (diagnostic.maybe('graphs')?.items() ?? []).flatMap(
    (graph) => graph.maybe('Krate') ?? [],
  );
  const name = crates[0]?.at('name').filled() ?? '';
  const same = crates.filter((crate) => crate.at('name').value === name);
  return {
    package: name,
    installed: [...new Set(same.map((crate) => crate.at('version').filled()))],
  };
}

/** What is wrong. A license file that cannot be read has the text at a label. */
function titleOf(diagnostic: Shape): string {
  const message = diagnostic.at('message');
  const labels = diagnostic.maybe('labels')?.items() ?? [];
  const texts = [message, ...labels.map((label) => label.at('message'))].map((text) => text.text());
  return texts.find((text) => text.trim() !== '') ?? message.filled();
}

function readFinding(diagnostic: Shape, level: 'alert' | 'notice'): Finding {
  const advisory = diagnostic.maybe('advisory');
  const crate = crateOf(diagnostic);
  const code = diagnostic.maybe('code')?.text() ?? '';
  return {
    severity: 'UNKNOWN',
    score: null,
    ids: [],
    url: '',
    title: titleOf(diagnostic),
    ...(advisory === null ? {} : readAdvisory(advisory)),
    ...crate,
    ...fixOf(diagnostic, crate.installed),
    advice: [`cargo deny ${level === 'alert' ? 'error' : 'warning'}`, code]
      .filter(Boolean)
      .join(': '),
    where: [],
    level,
  };
}

interface Counts {
  readonly name: string;
  readonly errors: number;
  readonly warnings: number;
}

/** `advisories (1 error, 2 warnings)`, or only the name of a check that found nothing. */
function checkText({ name, errors, warnings }: Counts): string {
  const counts = [
    ...(errors === 0 ? [] : [plural(errors, 'error', 'errors')]),
    ...(warnings === 0 ? [] : [plural(warnings, 'warning', 'warnings')]),
  ].join(', ');
  return counts === '' ? name : `${name} (${counts})`;
}

function read(content: string, part: Shape): Report {
  const lines = readLines(content);
  const report = new Shape(lines, 'report');
  const [summary, ...others] = ofType(lines, 'summary');
  if (summary === undefined || others.length > 0) {
    return report.fail('does not have exactly one summary, so cargo deny did not finish');
  }
  const checks = CHECKS.flatMap((name) => {
    const stats = summary.maybe(name);
    return stats === null
      ? []
      : [{ name, errors: stats.at('errors').count(), warnings: stats.at('warnings').count() }];
  });
  if (checks.length === 0) {
    summary.fail('has no check');
  }
  const wanted = (part.maybe('checks')?.items() ?? []).map((check) => check.oneOf(CHECKS));
  const missing = wanted.filter((name) => checks.every((check) => check.name !== name));
  const diagnostics = ofType(lines, 'diagnostic');
  const errors = diagnostics.filter((one) => ['error', 'bug'].includes(one.at('severity').text()));
  const warnings = diagnostics.filter((one) => one.at('severity').value === 'warning');
  const counted = {
    errors: checks.reduce((sum, check) => sum + check.errors, 0),
    warnings: checks.reduce((sum, check) => sum + check.warnings, 0),
  };
  return {
    findings: [
      ...errors.map((diagnostic) => readFinding(diagnostic, 'alert')),
      ...warnings.map((diagnostic) => readFinding(diagnostic, 'notice')),
    ],
    scanned: checks.map((check) => checkText(check)).join(', '),
    incomplete: [
      ...missing.map((name) => `the check ${name} did not run`),
      ...(errors.length < counted.errors
        ? [`the log has ${errors.length} of ${plural(counted.errors, 'error', 'errors')}`]
        : []),
      ...(warnings.length < counted.warnings
        ? [`the log has ${warnings.length} of ${plural(counted.warnings, 'warning', 'warnings')}`]
        : []),
    ].join('; '),
    notes: [],
  };
}

export const cargoDeny: ReportFormat = { keys: ['checks'], read };
