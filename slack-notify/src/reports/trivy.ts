// `trivy fs|image|repo --format json`: https://trivy.dev/docs/latest/configuration/reporting/
import { type Finding, type Report, type ReportFormat, SEVERITIES } from '#slack-notify/finding';
import { Shape } from '#slack-notify/shape';
import { plural } from '#slack-notify/text';

const SCHEMA_VERSION = 2;
const CLASSES = ['os-pkgs', 'lang-pkgs'];
/** Other results of Trivy, which this format does not list. */
const OTHER_RESULTS = ['Secrets', 'Misconfigurations'] as const;
/** The IDs that other scanners know; one ID of a distribution can stand for several of them. */
const SHARED_ID = /^(?:CVE|GHSA)-/u;

/** A lockfile or an image layer in which Trivy looked for packages. */
interface Target {
  readonly path: string;
  readonly name: string;
  readonly type: string;
  readonly class: string;
  readonly packages: readonly Shape[];
  readonly vulnerabilities: readonly Shape[];
}

function list(shape: Shape, key: string): readonly Shape[] {
  return shape.maybe(key)?.items() ?? [];
}

function readTarget(result: Shape): Target {
  return {
    path: result.path,
    name: result.at('Target').filled(),
    type: result.maybe('Type')?.text() ?? '',
    class: result.at('Class').filled(),
    packages: list(result, 'Packages'),
    vulnerabilities: list(result, 'Vulnerabilities'),
  };
}

function scoreOf(vulnerability: Shape): number | null {
  const all = vulnerability.maybe('CVSS');
  const source = vulnerability.maybe('SeveritySource')?.text() ?? '';
  const names = [source, 'nvd', 'ghsa', ...(all?.entries().map(([name]) => name) ?? [])];
  const scores = names.flatMap((name) => {
    const cvss = all?.maybe(name);
    return ['V3Score', 'V40Score'].map((key) => cvss?.maybe(key)?.number() ?? 0);
  });
  return scores.find((score) => score > 0) ?? null;
}

/** Trivy says of the packages of some lockfiles that only development needs them. */
function readDevelopment(target: Target, id: string): Pick<Finding, 'development'> {
  const found = target.packages.find((item) => item.maybe('ID')?.value === id);
  return id === '' || found === undefined
    ? {}
    : { development: found.maybe('Dev')?.flag() ?? false };
}

function readFinding(target: Target, vulnerability: Shape): Finding {
  const text = (key: string): string => vulnerability.maybe(key)?.text() ?? '';
  const others = list(vulnerability, 'VendorIDs').map((id) => id.text());
  const fix = text('FixedVersion').trim();
  return {
    severity: vulnerability.at('Severity').oneOf(SEVERITIES),
    score: scoreOf(vulnerability),
    ids: [
      vulnerability.at('VulnerabilityID').filled(),
      ...others.filter((id) => SHARED_ID.test(id)),
    ],
    url: text('PrimaryURL'),
    title: text('Title') || text('Description'),
    package: vulnerability.at('PkgName').filled(),
    installed: [text('InstalledVersion')].filter(Boolean),
    fix: fix === '' ? null : fix,
    advice: '',
    where: [target.name],
    ...readDevelopment(target, text('PkgID')),
  };
}

/** `{"uv.lock": "uv"}`: the report has these targets, each once and of this type, and no other. */
function targetProblems(option: Shape | null, targets: readonly Target[]): readonly string[] {
  if (option === null) {
    return [];
  }
  const expected = new Map(option.entries().map(([name, type]) => [name, type.filled()]));
  const wrong = targets.flatMap((target, index) => {
    const type = expected.get(target.name);
    if (type === undefined) {
      return [`${target.path} is a target that was not expected`];
    }
    if (type !== target.type) {
      return [`${target.name} was not read as ${type}`];
    }
    const repeated = targets.findIndex(({ name }) => name === target.name) !== index;
    return repeated ? [`${target.name} is there more than once`] : [];
  });
  const missing = [...expected.keys()].filter((name) =>
    targets.every((target) => target.name !== name),
  );
  return [...missing.map((name) => `${name} was not scanned`), ...wrong];
}

/** `{"pnpm": ["typescript"]}`: each target of this name, type or class has these packages. */
function packageProblems(option: Shape | null, targets: readonly Target[]): readonly string[] {
  return (option?.entries() ?? []).flatMap(([key, names]) => {
    const wanted = names.texts();
    const chosen = targets.filter((target) =>
      [target.name, target.type, target.class].includes(key),
    );
    if (chosen.length === 0) {
      return [`${key} was not scanned`];
    }
    return chosen.flatMap((target) => {
      const found = new Set(target.packages.map((item) => item.maybe('Name')?.value));
      return wanted
        .filter((name) => !found.has(name))
        .map((name) => `${key} was read without its package ${name}`);
    });
  });
}

/** What the report itself shows: a target that was not read, or results that no field has. */
function reportProblems(results: readonly Shape[], targets: readonly Target[]): readonly string[] {
  // Trivy lists the packages by default. Without them nothing shows that a target was read.
  const empty = targets.filter(
    ({ packages, vulnerabilities }) => packages.length === 0 && vulnerabilities.length === 0,
  );
  const others = results.flatMap((result) => OTHER_RESULTS.flatMap((key) => list(result, key)));
  return [
    ...empty.map(({ path }) => `${path} has no packages`),
    ...(others.length === 0
      ? []
      : [`${others.length} of its results are secrets or misconfigurations, not shown here`]),
  ];
}

function scannedText(targets: readonly Target[]): string {
  const packages = targets.reduce((sum, target) => sum + target.packages.length, 0);
  const text = plural(targets.length, 'target', 'targets');
  return packages === 0 ? text : `${plural(packages, 'package', 'packages')} in ${text}`;
}

/** A distribution that has ended gets no new advisories, so a scan of it can look clean. */
function supportNotes(report: Shape): readonly string[] {
  const system = report.maybe('Metadata')?.maybe('OS') ?? null;
  if (system?.maybe('EOSL')?.flag() !== true) {
    return [];
  }
  const name = `${system.at('Family').text()} ${system.at('Name').text()}`;
  return [`${name} is no longer supported, so Trivy can miss vulnerabilities`];
}

function read(content: string, part: Shape): Report {
  const report = Shape.parse(content, 'report');
  if (report.at('SchemaVersion').value !== SCHEMA_VERSION) {
    report.at('SchemaVersion').fail(`is not ${SCHEMA_VERSION}`);
  }
  const results = list(report, 'Results');
  const targets = results
    .filter((result) => CLASSES.includes(result.maybe('Class')?.text() ?? ''))
    .map((result) => readTarget(result));
  if (targets.length === 0) {
    report.fail('has no result about packages, so nothing was scanned');
  }
  const problems = [
    ...targetProblems(part.maybe('targets'), targets),
    ...packageProblems(part.maybe('packages'), targets),
    ...reportProblems(results, targets),
  ];
  return {
    findings: targets.flatMap((target) =>
      target.vulnerabilities.map((vulnerability) => readFinding(target, vulnerability)),
    ),
    scanned: scannedText(targets),
    incomplete: [...new Set(problems)].join('; '),
    notes: supportNotes(report),
  };
}

export const trivy: ReportFormat = { keys: ['targets', 'packages'], read };
