// `docker scout cves --format sarif`: https://docs.docker.com/reference/cli/docker/scout/cves/
import { rated } from '#slack-notify/cvss';
import { type Finding, type Report, type ReportFormat, SEVERITIES } from '#slack-notify/finding';
import { Shape } from '#slack-notify/shape';

/** A line of a result's text, such as `  Fixed version   : 1.2.3`. */
const LINE = /^\s*([A-Za-z][A-Za-z\s]*):(.*)$/u;
const PURL = /^pkg:([^/]+)\/([^@?#]+)(?:@([^?#]+))?/u;
/** The types whose first part names the distribution and not the package. */
const DISTRIBUTIONS = ['apk', 'deb', 'rpm'];
const MARKDOWN_LINK = /\[([^\]]*)\]\([^)]*\)/gu;

function fieldsOf(text: string): ReadonlyMap<string, string> {
  return new Map(
    text.split('\n').flatMap((line) => {
      const [, name = '', value = ''] = LINE.exec(line) ?? [];
      return name === '' ? [] : [[name.trimEnd().toLowerCase(), value.trim()] as const];
    }),
  );
}

function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** The package of a purl such as `pkg:deb/debian/openssl@3.0.1?os_name=debian`. */
function packageOf(purl: string): { readonly name: string; readonly version: string } | null {
  const [, type = '', path = '', version = ''] = PURL.exec(purl) ?? [];
  const name = DISTRIBUTIONS.includes(type) ? path.slice(path.lastIndexOf('/') + 1) : path;
  return name === '' ? null : { name: decoded(name), version: decoded(version) };
}

/** The first line of prose; the short description of a rule is only its ID. */
function titleOf(rule: Shape | undefined): string {
  const help = rule?.maybe('help')?.maybe('text')?.text() ?? '';
  const lines = help.split('\n').map((line) => line.replace(/^[\s>]+/u, '').trim());
  const prose = lines.find((line) => line !== '' && !/^(?:#|\||```)/u.test(line)) ?? '';
  return prose.replaceAll(MARKDOWN_LINK, '$1').replaceAll('`', '');
}

function readFinding(result: Shape, rules: ReadonlyMap<string, Shape>): Finding {
  const id = result.at('ruleId').filled();
  const rule = rules.get(id);
  const message = result.at('message').at('text');
  const fields = fieldsOf(message.text());
  const item = packageOf(fields.get('package') ?? '') ?? message.fail('names no package');
  const level = fields.get('severity')?.toUpperCase();
  const severity = SEVERITIES.find((known) => known === level);
  // The score of the rule is always 3.1 when nobody rated the vulnerability.
  const security =
    level === 'UNSPECIFIED' ? null : rule?.maybe('properties')?.maybe('security-severity')?.value;
  const byScore = rated(Number(fields.get('cvss score') || security) || null);
  const fix = fields.get('fixed version') ?? '';
  return {
    severity: severity ?? byScore.severity,
    score: byScore.score,
    ids: [id],
    url: rule?.maybe('helpUri')?.text() ?? '',
    title: titleOf(rule),
    package: item.name,
    installed: [item.version].filter(Boolean),
    fix: fix === '' || fix.toLowerCase() === 'not fixed' ? null : fix,
    advice: '',
    where: [],
  };
}

function read(content: string): Report {
  const report = Shape.parse(content, 'report');
  if (report.at('version').value !== '2.1.0') {
    report.at('version').fail('is not 2.1.0');
  }
  const runs = report.at('runs');
  const [run, ...others] = runs.items();
  if (run === undefined || others.length > 0) {
    return runs.fail('does not have exactly one run');
  }
  const driver = run.at('tool').at('driver');
  if (driver.at('name').text().toLowerCase() !== 'docker scout') {
    driver.at('name').fail('is not docker scout');
  }
  const rules = new Map(
    (driver.maybe('rules')?.items() ?? []).map((rule) => [rule.at('id').filled(), rule]),
  );
  return {
    findings: run
      .at('results')
      .items()
      .map((result) => readFinding(result, rules)),
    // The report does not say how many packages the image has.
    scanned: '',
    incomplete: '',
    notes: [],
  };
}

export const dockerScout: ReportFormat = { keys: [], read };
