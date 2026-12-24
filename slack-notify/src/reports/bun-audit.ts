// `bun audit --json`: https://bun.sh/docs/install/audit. It does not say which versions are
// installed, so the file can have what `bun pm ls --all` writes before the report.
import { stripVTControlCharacters } from 'node:util';

import { onePerAdvisory, packageEntries, parseReport } from '#slack-notify/advisories';
import type { Finding, Report, ReportFormat } from '#slack-notify/finding';
import { readNpmAdvisory } from '#slack-notify/npm-advisory';
import { checkExitCode } from '#slack-notify/report-options';
import type { Scope } from '#slack-notify/scope';
import type { Shape } from '#slack-notify/shape';
import { plural } from '#slack-notify/text';
import { fixFromVulnerable, installedIn } from '#slack-notify/versions';

/** The start of the report, after the list of packages and the header of bun audit. */
const REPORT_START = /^[ \t]*\{/mu;

/** `│   └── leftpad@1.0.2`. A package of the workspace has no number for a version. */
const TREE_LINE = /^[\s├└│─]+([^\s├└│─].*)@(\d[^\s@]*)$/u;

function readTree(tree: string): ReadonlyMap<string, readonly string[]> {
  const installed = new Map<string, readonly string[]>();
  for (const line of stripVTControlCharacters(tree).split('\n')) {
    const [, name, version] = TREE_LINE.exec(line.trimEnd()) ?? [];
    if (name !== undefined && version !== undefined) {
      installed.set(name, [...new Set([...(installed.get(name) ?? []), version])]);
    }
  }
  return installed;
}

function readAdvisory(advisory: Shape, name: string, versions: readonly string[]): Finding {
  const range = advisory.maybe('vulnerable_versions')?.text() ?? '';
  const installed = installedIn(range, versions);
  return {
    ...readNpmAdvisory(advisory),
    package: name,
    installed,
    ...fixFromVulnerable(range, installed),
    where: [],
  };
}

function read(content: string, part: Shape, scope: Scope): Report {
  const start = Math.max(content.search(REPORT_START), 0);
  const report = parseReport(content.slice(start));
  const installed = readTree(content.slice(0, start));
  const findings = packageEntries(report).flatMap(([name, advisories]) =>
    advisories.items().map((advisory) => readAdvisory(advisory, name, installed.get(name) ?? [])),
  );
  checkExitCode(part, scope, findings.length > 0);
  const packages = [...installed.values()].flat().length;
  return {
    findings: onePerAdvisory(findings),
    scanned: packages === 0 ? '' : plural(packages, 'package', 'packages'),
    incomplete: '',
    notes: [],
  };
}

export const bunAudit: ReportFormat = { keys: ['exit-code'], read };
