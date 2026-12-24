// `pip-audit --format json`: https://github.com/pypa/pip-audit
import { firstLine, onePerAdvisory, osvUrl, parseReport } from '#slack-notify/advisories';
import type { Finding, Report, ReportFormat } from '#slack-notify/finding';
import { checkExitCode } from '#slack-notify/report-options';
import type { Scope } from '#slack-notify/scope';
import type { Shape } from '#slack-notify/shape';
import { plural } from '#slack-notify/text';
import { above } from '#slack-notify/versions';

function readFix(versions: Shape | null, installed: string): Pick<Finding, 'fix'> {
  if (versions === null) {
    return {};
  }
  const fixes = above(installed, versions.texts());
  return { fix: fixes.length === 0 ? null : fixes.join(', ') };
}

function readDependency(dependency: Shape): readonly Finding[] {
  const name = dependency.at('name').filled();
  const version = dependency.at('version').filled();
  return dependency
    .at('vulns')
    .items()
    .map((vulnerability) => {
      const id = vulnerability.at('id').filled();
      const aliases = vulnerability.maybe('aliases')?.texts() ?? [];
      return {
        // pip-audit does not say how severe an advisory is.
        severity: 'UNKNOWN',
        score: null,
        ids: [id, ...aliases.toSorted()],
        url: osvUrl(id),
        title: firstLine(vulnerability.maybe('description')?.text() ?? ''),
        package: name,
        installed: [version],
        ...readFix(vulnerability.maybe('fix_versions'), version),
        advice: '',
        where: [],
      };
    });
}

function read(content: string, part: Shape, scope: Scope): Report {
  const dependencies = parseReport(content).at('dependencies');
  const all = dependencies.items();
  if (all.length === 0) {
    dependencies.fail('is empty, so nothing was scanned');
  }
  const scanned = all.filter((dependency) => dependency.maybe('skip_reason') === null);
  const findings = scanned.flatMap((dependency) => readDependency(dependency));
  const skipped = all.length - scanned.length;
  checkExitCode(part, scope, findings.length > 0);
  return {
    findings: onePerAdvisory(findings),
    scanned: plural(scanned.length, 'package', 'packages'),
    incomplete: skipped === 0 ? '' : `pip-audit skipped ${plural(skipped, 'package', 'packages')}`,
    notes: [],
  };
}

export const pipAudit: ReportFormat = { keys: ['exit-code'], read };
