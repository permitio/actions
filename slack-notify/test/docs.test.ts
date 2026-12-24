// The documentation is checked like code: each example builds a message, each table has the options
// that the code reads, and each link leads somewhere.
// oxlint-disable import/max-dependencies -- It compares the pages with every list of the code.
import assert from 'node:assert/strict';
import { existsSync, globSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { COMMON_KEYS } from '#slack-notify/common';
import { FORMATS } from '#slack-notify/formats';
import { MESSAGES } from '#slack-notify/messages';
import { names } from '#slack-notify/part';
import { PART_KEYS } from '#slack-notify/part-fields';
import { PARTS } from '#slack-notify/parts';
import { Shape } from '#slack-notify/shape';
import { NOW, runAction } from '#slack-notify-test/fakes';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const README = 'slack-notify/README.md';
const PARTS_PAGE = 'slack-notify/docs/parts.md';
const REPORTS_PAGE = 'slack-notify/docs/reports.md';
const PAGES = globSync(['*.md', 'slack-notify/**/*.md'], { cwd: ROOT }).toSorted();

const FENCE = /^(?<indent> *)```(?<language>\w*)\n(?<text>[\s\S]*?)\n\k<indent>```$/gmu;
const HEADING = /^#+ (.+)$/gmu;

function read(path: string): string {
  return readFileSync(join(ROOT, path), 'utf8');
}

function groups(text: string, pattern: RegExp): readonly string[] {
  return Array.from(text.matchAll(pattern), ([, group = '']) => group);
}

// The examples

interface Block {
  /** The page and its line, for the name of a test. */
  readonly place: string;
  readonly language: string;
  readonly text: string;
}

function blocksOf(page: string): readonly Block[] {
  const content = read(page);
  return Array.from(content.matchAll(FENCE), ({ groups: found, index }) => ({
    place: `${page}:${content.slice(0, index).split('\n').length}`,
    language: found?.['language'] ?? '',
    text: (found?.['text'] ?? '').replaceAll(new RegExp(`^${found?.['indent'] ?? ''}`, 'gmu'), ''),
  }));
}

const BLOCKS = PAGES.filter((page) => page !== 'CLAUDE.md').flatMap((page) => blocksOf(page));

interface Example {
  readonly place: string;
  readonly message: string;
  readonly config: Shape;
  /** The names of the inputs that the step gives. */
  readonly inputs: readonly string[];
  /** The jobs and the steps that the workflow shows, or null when it shows none. */
  readonly jobs: readonly string[] | null;
  readonly steps: readonly string[] | null;
}

/** The step of a workflow that uses this action, with its `config`. */
function workflowExample({ place, text }: Block): readonly Example[] {
  const step = text.slice(text.search(/uses: permitio\/actions\/slack-notify@/u));
  const { indent = '', message = '' } =
    /^(?<indent> *)message: (?<message>\S+)$/mu.exec(step)?.groups ?? {};
  if (!text.includes('permitio/actions/slack-notify@') || message === '') {
    return [];
  }
  const config = new RegExp(`^${indent}config: \\|\\n((?:${indent} +.*(?:\\n|$))+)`, 'mu');
  const [json = ''] = groups(step, new RegExp(config, 'gmu'));
  const [jobs] = groups(text, /^ *needs: \[(.+)\]$/gmu);
  const ids = groups(text, /^[ -]*id: (\S+)$/gmu);
  return [
    {
      place,
      message,
      config: Shape.parse(json, `the config at ${place}`),
      inputs: groups(step, new RegExp(`^${indent}([\\w-]+):`, 'gmu')),
      jobs: jobs?.split(', ') ?? null,
      steps: ids.length > 0 || text.includes('runs-on:') ? ids : null,
    },
  ];
}

function partExample(place: string, message: string, part: Shape): Example {
  const config = new Shape({ title: 'Example', parts: [part.value] }, `the part at ${place}`);
  return { place, message, config, inputs: ['needs', 'steps'], jobs: null, steps: null };
}

/** A part by itself, in each message that takes its type. */
function partExamples(place: string, part: Shape): readonly Example[] {
  const inChecks = ['check', 'job'].includes(part.at('type').text());
  return ['security-scan', ...(inChecks ? ['checks'] : [])].map((message) =>
    partExample(place, message, part),
  );
}

const JSON_BLOCKS = BLOCKS.filter(({ language }) => language === 'json').map(({ place, text }) => ({
  place,
  json: Shape.parse(text, place),
}));
const PART_BLOCKS = JSON_BLOCKS.filter(
  ({ json }) => json.isObject() && json.maybe('type') !== null,
);
const DATA_BLOCKS = JSON_BLOCKS.filter((block) => !PART_BLOCKS.includes(block));
const EXAMPLES = [
  ...BLOCKS.filter(({ language }) => language === 'yaml').flatMap((block) =>
    workflowExample(block),
  ),
  ...PART_BLOCKS.flatMap(({ place, json }) => partExamples(place, json)),
];

/** What each output of an example is in a run in which all is well. */
const OUTPUTS: Readonly<Record<string, string>> = {
  checked: '12',
  count: '0',
  deleted: '0',
  'exit-code': '0',
  failed: '0',
  found: '0',
  image: 'web:1.2.3',
  locations: 'skipped',
  mode: 'delete',
  'npm-tag': 'latest',
  result: 'success',
  unreleased: '0',
  verified: '0',
};

const EVENT = {
  release: {
    tag_name: 'v1.2.3',
    name: 'v1.2.3',
    html_url: 'https://github.com/octo/example/releases/tag/v1.2.3',
    prerelease: false,
  },
  repository: { default_branch: 'main' },
};

function wordsOf(text: string | undefined): readonly string[] {
  return (text ?? '').split(/[\s,]+/u).filter(Boolean);
}

/** The file that a part reads in such a run, by its type, or by its format for a report. */
const CLEAN_FILES: Readonly<Record<string, (part: Shape) => unknown>> = {
  'bun-audit': () => ({}),
  'bundler-audit': () => ({ version: '0.9.3', created_at: NOW.toISOString(), results: [] }),
  'cargo-audit': () => ({
    lockfile: { 'dependency-count': 2 },
    vulnerabilities: { count: 0, list: [] },
  }),
  'cargo-deny': (part) => {
    const checks = part.at('checks').items();
    const fields = checks.map((check) => [check.text(), { errors: 0, warnings: 0 }]);
    return { type: 'summary', fields: Object.fromEntries(fields) };
  },
  check: (part) => {
    const keys = part.at('counts').items();
    const counts = keys.map((count) => [count.at('key').text(), 0]);
    return { result: 'passed', ...Object.fromEntries(counts) };
  },
  'code-scanning-alerts': () => [[]],
  'composer-audit': () => ({ advisories: [], abandoned: [], filter: [], cooldown: [] }),
  'dependabot-alerts': () => [[]],
  'dependabot-queue': () => [],
  'docker-scout': () => ({
    version: '2.1.0',
    runs: [{ tool: { driver: { name: 'docker scout' } }, results: [] }],
  }),
  findings: () => ({ scanned: '2 packages', incomplete: [], findings: [] }),
  // The only one that is a stream of objects.
  govulncheck: () =>
    [
      { config: { scanner_name: 'govulncheck', protocol_version: 'v1.0.0' } },
      { SBOM: { modules: [{ path: 'stdlib' }], roots: ['example.com/demo'] } },
      { osv: { id: 'GO-2099-0001' } },
    ]
      .map((message) => JSON.stringify(message, null, 2))
      .join('\n'),
  'last-run': () => [
    {
      conclusion: 'success',
      status: 'completed',
      url: 'https://github.com/octo/example/actions/runs/41',
      createdAt: NOW.toISOString(),
    },
  ],
  'nuget-audit': (part) => ({
    version: 1,
    parameters: '--vulnerable --include-transitive',
    projects: wordsOf(part.at('projects').text()).map((path) => ({ path })),
  }),
  'osv-scanner': (part) => ({
    results: [
      {
        source: { path: `/work/${part.at('lockfile').text()}` },
        packages: [
          { package: { name: 'demo', version: '1.0.0', ecosystem: part.at('ecosystem').text() } },
        ],
      },
    ],
  }),
  'pip-audit': () => ({ dependencies: [{ name: 'demo', version: '1.0.0', vulns: [] }] }),
  'pnpm-audit': () => ({
    advisories: {},
    metadata: {
      vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0 },
      totalDependencies: 2,
    },
  }),
  trivy: (part) => {
    const targets = part.maybe('targets')?.entries() ?? [['web', new Shape('debian', 'type')]];
    const [packages = []] = (part.maybe('packages')?.entries() ?? []).map(([, some]) =>
      some.items().map((name) => ({ Name: name.text() })),
    );
    return {
      SchemaVersion: 2,
      Results: targets.map(([name, type]) => ({
        Target: name,
        Class: 'lang-pkgs',
        Type: type.text(),
        Packages: [{ Name: 'demo' }, ...packages],
      })),
    };
  },
  waivers: () => ({ entries: [] }),
  zizmor: () => [],
};

function cleanFile(part: Shape): string {
  const kind = (part.maybe('format') ?? part.at('type')).text();
  const content = CLEAN_FILES[kind]?.(part) ?? assert.fail(`CLEAN_FILES has no ${kind}`);
  return typeof content === 'string' ? content : JSON.stringify(content);
}

function filesOf({ message, config }: Example): Readonly<Record<string, string>> {
  const parts = config.maybe('parts')?.items() ?? [];
  const reports = parts.flatMap((part) => {
    const file = part.maybe('file')?.text();
    const each = part.maybe('names') === null ? [''] : wordsOf(part.at('names').text());
    return file === undefined
      ? []
      : each.map((name) => [basename(file).replace('{name}', name), cleanFile(part)] as const);
  });
  const accept = config.maybe('accept')?.text();
  return Object.fromEntries([
    ...reports,
    ...(accept === undefined ? [] : [[accept, '[]'] as const]),
    ...(message === 'verified-secrets' ? [[basename(config.at('file').text()), ''] as const] : []),
  ]);
}

/** The IDs of the jobs, or of the steps, that a configuration names. */
function namedIn(config: Shape, root: 'needs' | 'steps'): readonly string[] {
  const keys = root === 'needs' ? ['job', 'publish-job'] : ['step'];
  const all = [config, ...(config.maybe('parts')?.items() ?? [])];
  return [
    ...groups(JSON.stringify(config.value), new RegExp(`\\b${root}\\.([\\w-]+)\\.`, 'gu')),
    ...all
      .flatMap((options) => keys.flatMap((key) => names(options.maybe(key))))
      .filter((id) => !id.startsWith('needs.')),
  ];
}

/** The `needs` or the `steps` input of a run in which all passed, or all failed. */
function contextOf(example: Example, root: 'needs' | 'steps', passed: boolean): string {
  const { config, inputs, jobs, steps } = example;
  if (!inputs.includes(root)) {
    return '';
  }
  const ids = (root === 'needs' ? jobs : steps) ?? namedIn(config, root);
  const text = JSON.stringify(config.value);
  const outputsOf = (id: string): Readonly<Record<string, string>> =>
    Object.fromEntries(
      groups(text, new RegExp(`\\b${root}\\.${id}\\.outputs\\.([\\w-]+)`, 'gu')).map((name) => [
        name,
        OUTPUTS[name] ?? assert.fail(`OUTPUTS has no ${name}`),
      ]),
    );
  const result = passed ? 'success' : 'failure';
  return JSON.stringify(
    Object.fromEntries(
      ids.map((id) => [id, { result, outcome: result, outputs: passed ? outputsOf(id) : {} }]),
    ),
  );
}

type Setup = NonNullable<Parameters<typeof runAction>[1]>;

function setupOf(example: Example, passed: boolean): Setup {
  return {
    inputs: {
      message: example.message,
      config: JSON.stringify(example.config.value),
      needs: contextOf(example, 'needs', passed),
      steps: contextOf(example, 'steps', passed),
      'dry-run': 'true',
    },
    env: { RUNNER_TEMP: '.' },
    event: EVENT,
    files: passed ? filesOf(example) : {},
  };
}

for (const example of EXAMPLES) {
  const { place, message } = example;

  void test(`The example at ${place} builds a ${message} message`, async (context) => {
    const { code, lines, outputs } = await runAction(context, setupOf(example, true));
    assert.equal(code, 0, lines.join('\n'));
    assert.match(outputs['outcome'] ?? '', /^(?:dry-run|nothing)$/u);
    assert.equal(outputs['complete'], 'true', outputs['payload']);
    if (message !== 'notice') {
      assert.equal(outputs['level'], 'ok', outputs['payload']);
    }
  });

  // Its message is about a secret, and not about the scan.
  if (message !== 'verified-secrets') {
    void test(`The example at ${place} tells of a run that failed as ${message}`, async (context) => {
      const { code, lines, outputs } = await runAction(context, setupOf(example, false));
      assert.equal(code, 0, lines.join('\n'));
      assert.equal(outputs['outcome'], 'dry-run');
      assert.match(outputs['level'] ?? '', /^(?:alert|notice)$/u);
    });
  }
}

void test('The example of verified-secrets tells of a secret', async (context) => {
  const example = EXAMPLES.find(({ message }) => message === 'verified-secrets');
  assert.ok(example);
  const setup = setupOf(example, true);
  const { code, outputs } = await runAction(context, {
    ...setup,
    inputs: { ...setup.inputs, steps: '{"scan": {"outputs": {"verified": "1"}}}' },
    files: { 'secrets.json': '{"DetectorName": "Demo", "Verified": true}' },
  });
  assert.deepEqual([code, outputs['level']], [0, 'alert']);
});

/** The configuration that reads the file of an example, by what the file has. */
function readerOf(file: Shape): unknown {
  const part = { title: 'Example', file: 'example.json' };
  if (file.isList()) {
    const report = { type: 'report', format: 'findings', title: 'Empty', file: 'empty.json' };
    return { title: 'Example', accept: 'example.json', parts: [report] };
  }
  const has = (key: string): boolean => file.maybe(key) !== null;
  if (has('entries')) {
    return { title: 'Example', parts: [{ ...part, type: 'waivers' }] };
  }
  if (has('findings')) {
    return { title: 'Example', parts: [{ ...part, type: 'report', format: 'findings' }] };
  }
  const known = ['result', 'exit_code', 'reason', 'lines'];
  const counts = file
    .entries()
    .filter(([key]) => !known.includes(key))
    .map(([key]) => ({ key, one: 'example', many: 'examples' }));
  return { title: 'Example', parts: [{ ...part, type: 'check', counts }] };
}

for (const { place, json } of DATA_BLOCKS) {
  void test(`The file at ${place} can be read`, async (context) => {
    const { code, lines, outputs } = await runAction(context, {
      inputs: {
        message: 'security-scan',
        config: JSON.stringify(readerOf(json)),
        'dry-run': 'true',
      },
      files: {
        'example.json': JSON.stringify(json.value),
        'empty.json': JSON.stringify({ scanned: '2 packages', incomplete: [], findings: [] }),
      },
    });
    assert.equal(code, 0, lines.join('\n'));
    assert.deepEqual([outputs['outcome'], outputs['complete']], ['dry-run', 'true']);
    assert.doesNotMatch(outputs['payload'] ?? '', /example\.json|be read|No result/u);
  });
}

// The names

/** The text from a heading to the next one, without its code blocks. */
function sectionOf(page: string, heading: string): string {
  const sections = read(page).replaceAll(FENCE, '').split(/^#+ /mu);
  const section = sections.find((text) => text.startsWith(`${heading}\n`));
  return section ?? assert.fail(`${page} has no heading "${heading}"`);
}

/** The names in the first column of the tables of `text`. */
function namesIn(text: string): readonly string[] {
  return groups(text, /^\| (`[^|]+`) *\|/gmu).flatMap((cell) => groups(cell, /`([^`]+)`/gu));
}

function headingsOf(page: string): readonly string[] {
  return groups(read(page).replaceAll(FENCE, ''), HEADING);
}

function assertSame(actual: readonly string[], expected: readonly string[]): void {
  assert.deepEqual(actual.toSorted(), expected.toSorted());
}

/** The headings that are only a name of the code. */
function sectionNames(page: string): readonly string[] {
  return headingsOf(page).flatMap((heading) => /^`([\w-]+)`$/u.exec(heading)?.[1] ?? []);
}

void test('Each message, part type and format has a section and an example', () => {
  const parts = PART_BLOCKS.map(({ json }) => json);
  assertSame(sectionNames(README), Object.keys(MESSAGES));
  assertSame(sectionNames(PARTS_PAGE), Object.keys(PARTS));
  assertSame(sectionNames(REPORTS_PAGE), Object.keys(FORMATS));
  const messages = EXAMPLES.map(({ message }) => message);
  assertSame([...new Set(messages)], Object.keys(MESSAGES));
  const types = parts.map((part) => part.at('type').text());
  assertSame([...new Set(types)], Object.keys(PARTS));
  const formats = parts.flatMap((part) => part.maybe('format')?.text() ?? []);
  assertSame([...new Set(formats)], Object.keys(FORMATS));
});

/** The names two spaces deep under `inputs:` or `outputs:`. */
function namesOfAction(key: string): readonly string[] {
  const [section = ''] = groups(
    read('slack-notify/action.yml'),
    new RegExp(`^${key}:\\n((?: .*\\n|\\n)+)`, 'gmu'),
  );
  return groups(section, /^ {2}([\w-]+):$/gmu);
}

void test('The README has each input and output of the action', () => {
  assertSame(namesIn(sectionOf(README, 'Inputs')), namesOfAction('inputs'));
  assertSame(namesIn(sectionOf(README, 'Outputs')), namesOfAction('outputs'));
});

void test('The examples use inputs of the action', () => {
  const known = namesOfAction('inputs');
  const unknown = EXAMPLES.flatMap(({ inputs }) => inputs).filter((name) => !known.includes(name));
  assert.deepEqual(unknown, []);
});

void test('The tables have the options of every message and of every part', () => {
  assertSame(namesIn(sectionOf(README, 'Options of every message')), COMMON_KEYS);
  assertSame(namesIn(sectionOf(PARTS_PAGE, 'Options of every part')), PART_KEYS);
});

for (const message of Object.keys(MESSAGES)) {
  void test(`The table of ${message} has its options`, async (context) => {
    const documented = namesIn(sectionOf(README, `\`${message}\``));
    const options = Object.fromEntries(documented.map((name) => [name, null]));
    const { lines } = await runAction(context, {
      inputs: { message, config: JSON.stringify({ ...options, 'no-such-option': null }) },
    });
    assert.match(lines[0] ?? '', /config has unknown keys: no-such-option$/u);
    // No message tells its options, so the names are those in its code.
    const [keys] = groups(read(`slack-notify/src/messages/${message}.ts`), /KEYS = \[([^\]]+)\]/gu);
    assert.ok(keys, 'The code has no list of its options');
    assertSame(documented, groups(keys, /'([^']+)'/gu));
  });
}

void test('The tables of the parts have their options', () => {
  const ofFormats = Object.values(FORMATS).flatMap(({ keys }) => keys);
  for (const [type, { keys }] of Object.entries(PARTS)) {
    const documented = namesIn(sectionOf(PARTS_PAGE, `\`${type}\``));
    assertSame(
      documented,
      keys.filter((key) => type !== 'report' || !ofFormats.includes(key)),
    );
  }
});

void test('The table of the formats has the options of each', () => {
  const rows = groups(sectionOf(REPORTS_PAGE, 'Formats'), /^\| (\[.+) \|$/gmu);
  const documented = rows.map((row) => {
    const [format = '', , options = ''] = row.split('|');
    return [groups(format, /`([^`]+)`/gu)[0], groups(options, /`([^`]+)`/gu)] as const;
  });
  const expected = Object.entries(FORMATS).map(([name, { keys }]) => [name, keys] as const);
  assert.deepEqual(Object.fromEntries(documented), Object.fromEntries(expected));
});

// The links

/** The anchors that GitHub gives the headings of a page. */
function anchorsOf(page: string): readonly string[] {
  const seen = new Map<string, number>();
  return headingsOf(page).map((heading) => {
    const words = heading.toLowerCase().replaceAll(/[^\p{L}\p{N}\s_-]/gu, '');
    const anchor = words.replaceAll(/\s/gu, '-');
    const before = seen.get(anchor) ?? 0;
    seen.set(anchor, before + 1);
    return before === 0 ? anchor : `${anchor}-${before}`;
  });
}

for (const page of PAGES) {
  void test(`The links of ${page} lead somewhere`, () => {
    const text = read(page)
      .replaceAll(FENCE, '')
      .replaceAll(/`[^`\n]+`/gu, '');
    const targets = [
      ...groups(text, /\]\(([^)\s]+)\)/gu),
      ...groups(text, /^\[[^\]]+\]: (\S+)$/gmu),
    ].filter((target) => !/^(?:https|mailto):/u.test(target));
    for (const target of targets) {
      const [path = '', anchor] = target.split('#');
      const file = path === '' ? page : join(dirname(page), path);
      assert.ok(existsSync(join(ROOT, file)), `${target} has no file`);
      if (anchor !== undefined) {
        assert.ok(anchorsOf(file).includes(anchor), `${target} has no heading`);
      }
    }
  });
}
