// `cargo audit --json`: https://github.com/rustsec/rustsec/tree/main/cargo-audit
import type { Finding, Report, ReportFormat } from '#slack-notify/finding';
import { readAdvisory } from '#slack-notify/rustsec';
import { Shape } from '#slack-notify/shape';
import { plural } from '#slack-notify/text';
import { fixFromPatched } from '#slack-notify/versions';

function crateOf(entry: Shape): Pick<Finding, 'package' | 'installed' | 'where'> {
  const crate = entry.at('package');
  return {
    package: crate.at('name').filled(),
    installed: [crate.at('version').filled()],
    where: [],
  };
}

function readVulnerability(entry: Shape, advice: string): Finding {
  const range = entry.at('versions').at('patched').texts().join(' || ');
  const crate = crateOf(entry);
  return {
    ...readAdvisory(entry.at('advisory')),
    ...crate,
    fix: range === '' ? null : fixFromPatched(range, crate.installed),
    advice,
  };
}

/** A crate that is unmaintained, unsound or yanked. Only a yanked one has no advisory. */
function readWarning(kind: string, entry: Shape): Finding {
  if (entry.maybe('advisory') !== null) {
    return readVulnerability(entry, `cargo audit warning: ${kind}`);
  }
  return {
    ...crateOf(entry),
    severity: 'UNKNOWN',
    score: null,
    ids: [],
    url: '',
    title: `${kind} version`,
    advice: `cargo audit warning: ${kind}`,
  };
}

function read(content: string): Report {
  const report = Shape.parse(content, 'report');
  const crates = report.at('lockfile').at('dependency-count');
  if (crates.count() === 0) {
    crates.fail('is 0, so nothing was scanned');
  }
  const vulnerabilities = report.at('vulnerabilities');
  const list = vulnerabilities.at('list').items();
  if (vulnerabilities.at('count').count() !== list.length) {
    vulnerabilities.fail('has another count than its list');
  }
  const ignored = report.maybe('settings')?.maybe('ignore')?.items().length ?? 0;
  const warnings = report.maybe('warnings')?.entries() ?? [];
  return {
    findings: [
      ...list.map((entry) => readVulnerability(entry, '')),
      ...warnings.flatMap(([kind, entries]) =>
        entries.items().map((entry) => readWarning(kind, entry)),
      ),
    ],
    scanned: [
      plural(crates.count(), 'crate', 'crates'),
      ...(ignored === 0
        ? []
        : [`without ${plural(ignored, 'advisory', 'advisories')} that its settings ignore`]),
    ].join(', '),
    incomplete: '',
    notes: [],
  };
}

export const cargoAudit: ReportFormat = { keys: [], read };
