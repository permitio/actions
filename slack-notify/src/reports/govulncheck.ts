// `govulncheck -format json`: https://pkg.go.dev/golang.org/x/vuln/cmd/govulncheck
import type { Finding, Report, ReportFormat } from '#slack-notify/finding';
import { Shape } from '#slack-notify/shape';
import { plural, urlPart } from '#slack-notify/text';

/** Between two objects of the stream: only the `{` of a new one is at the start of a line. */
const BETWEEN_MESSAGES = /^(?=\{)/mu;

/** How the code uses what is vulnerable, from the closest. */
const USES = ['called', 'imported', 'required'] as const;
type Use = (typeof USES)[number];

const ADVICE: Readonly<Record<Use, string>> = {
  called: 'the vulnerable code is called',
  imported: 'the vulnerable package is imported, its vulnerable code is not called',
  required: 'the module is required, its vulnerable package is not imported',
};

/** One entry of the stream: how one vulnerability reaches one module. */
interface Trace {
  readonly id: string;
  readonly module: string;
  readonly version: string;
  readonly fix: string | null;
  readonly use: Use;
  /** The line of the scanned code from which the call starts, or empty. */
  readonly from: string;
}

function readTrace(finding: Shape): Trace {
  const trace = finding.at('trace');
  const frames = trace.items();
  const vulnerable = frames[0] ?? trace.fail('is empty');
  const isCalled = vulnerable.maybe('function') !== null;
  const start = frames.length > 1 ? frames.at(-1)?.maybe('position') : null;
  const file = start?.maybe('filename')?.text() ?? '';
  const notCalled = vulnerable.maybe('package') === null ? 'required' : 'imported';
  return {
    id: finding.at('osv').filled(),
    module: vulnerable.at('module').filled(),
    version: vulnerable.maybe('version')?.text() ?? '',
    fix: finding.maybe('fixed_version')?.filled() ?? null,
    use: isCalled ? 'called' : notCalled,
    from: isCalled && file !== '' ? `${file}:${start?.maybe('line')?.count() ?? 0}` : '',
  };
}

/** govulncheck writes a vulnerability again for each closer use and each call. */
function toFinding(traces: readonly Trace[], entry: Shape | undefined): Finding | null {
  const [first] = traces;
  const use = USES.find((known) => traces.some((trace) => trace.use === known));
  if (first === undefined || use === undefined) {
    return null;
  }
  return {
    severity: 'UNKNOWN',
    score: null,
    ids: [first.id, ...(entry?.maybe('aliases')?.texts() ?? [])],
    url: `https://pkg.go.dev/vuln/${urlPart(first.id)}`,
    title: entry?.maybe('summary')?.text() ?? '',
    package: first.module,
    installed: [first.version].filter(Boolean),
    fix: first.fix,
    advice: ADVICE[use],
    where: [...new Set(traces.map(({ from }) => from).filter(Boolean))],
    called: use === 'called',
  };
}

function read(content: string, part: Shape): Report {
  const messages = content
    .split(BETWEEN_MESSAGES)
    .filter((text) => text.trim() !== '')
    .map((text, index) => Shape.parse(text, `report[${index}]`));
  const all = (key: string): readonly Shape[] =>
    messages.flatMap((message) => message.maybe(key) ?? []);
  const report = new Shape(messages, 'report');
  const [config = report.fail('has no config')] = all('config');
  if (config.at('scanner_name').value !== 'govulncheck') {
    config.at('scanner_name').fail('is not govulncheck');
  }
  const protocol = config.at('protocol_version');
  if (!protocol.text().startsWith('v1.')) {
    protocol.fail('is not v1');
  }
  const [sbom = report.fail('has no SBOM, so nothing was scanned')] = all('SBOM');
  const modules = sbom.at('modules').items();
  const isModuleScan = config.maybe('scan_level')?.value === 'module';
  if (modules.length === 0 || (!isModuleScan && sbom.at('roots').items().length === 0)) {
    sbom.fail('is empty, so nothing was scanned');
  }
  const entries = new Map(all('osv').map((entry) => [entry.at('id').filled(), entry]));
  if (entries.size === 0) {
    // Every scan has those of the standard library, also the ones that are fixed in its version.
    report.fail('has no entry of the vulnerability database, so nothing was compared');
  }
  const traces = Map.groupBy(
    all('finding').map((finding) => readTrace(finding)),
    ({ id, module, version }) => JSON.stringify([id, module, version]),
  );
  if (traces.size === 0 && part.maybe('step') === null && part.maybe('job') === null) {
    // Nothing marks the end of the stream, so one that was cut between two objects looks clean.
    report.fail('is clean, or govulncheck did not finish: the part needs one of step, job');
  }
  return {
    findings: [...traces.values()].flatMap(
      (group) => toFinding(group, entries.get(group[0]?.id ?? '')) ?? [],
    ),
    scanned: plural(modules.length, 'module', 'modules'),
    incomplete: '',
    notes: [],
  };
}

export const govulncheck: ReportFormat = { keys: [], read };
