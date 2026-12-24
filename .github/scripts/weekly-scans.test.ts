import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

interface Answer {
  readonly log?: string;
  readonly report?: string;
  readonly status?: number;
}

const FINISHED = '{"level":"info","msg":"finished scanning","chunks":4,"bytes":90}';
const SECRET = {
  DetectorName: 'Example',
  Raw: 'fake-raw-value',
  Redacted: 'fake****',
  SourceMetadata: {
    Data: { Git: { commit: '0123456789abcdef', file: 'demo/settings.txt', line: 7 } },
  },
};

function daysAgo(days: number): { createdAt: string } {
  const date = new Date(Date.now() - days * 86_400_000);
  return { createdAt: `${date.toISOString().slice(0, 19)}Z` };
}

/** Runs a script in a new repository, with programs that answer as told. */
function setUp(context: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'actions-weekly-'));
  context.after(() => rmSync(root, { recursive: true }));
  execFileSync('git', ['init', '--quiet', root]);
  const output = join(root, 'output');
  const locations = join(root, 'locations.txt');
  const install = (name: string, body: string) =>
    writeFileSync(join(root, name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o700 });
  const run = (script: string) => {
    writeFileSync(output, '');
    const { status, stdout, stderr } = spawnSync('bash', [join(import.meta.dirname, script)], {
      cwd: root,
      encoding: 'utf8',
      env: {
        PATH: `${root}:${process.env['PATH']}`,
        RUNNER_TEMP: root,
        GITHUB_OUTPUT: output,
        GITHUB_REPOSITORY: 'octo/example',
        LOCATIONS_FILE: locations,
      },
    });
    return { status, log: stdout + stderr, output: readFileSync(output, 'utf8') };
  };
  const history = ({ log = '3 commits scanned.', report = '[]', status = 0 }: Answer) => {
    install(
      'gitleaks',
      `echo '${log}'\necho '${report}' >"$RUNNER_TEMP/gitleaks.json"\nexit ${status}`,
    );
    return run('scan-history.sh');
  };
  const working = ({ log = FINISHED, report = '', status = 0 }: Answer) => {
    install('trufflehog', `echo '${log}' >&2\nprintf '%s' '${report}'\nexit ${status}`);
    return run('verify-secrets.sh');
  };
  const queue = (answer: string, status = 0) => {
    install('gh', `echo '${answer}'\nexit ${status}`);
    return run('dependabot-queue.sh');
  };
  return { root, locations, history, working, queue };
}

test('the scan of the history counts what it finds and passes', (context) => {
  const { history } = setUp(context);
  assert.deepEqual(history({ report: '[{}, {}]' }), {
    status: 0,
    log: 'Gitleaks found 2 possible secrets in the history.\n',
    output: 'findings=2\n',
  });
  assert.equal(history({}).output, 'findings=0\n');
});

test('a scan of the history that broke gives no count', (context) => {
  const { root, history, working } = setUp(context);
  for (const answer of [
    { status: 1 },
    { log: '0 commits scanned.' },
    { log: 'stderr is not empty 3 commits scanned.' },
    { report: '' },
    { report: '{}' },
    { report: '[{}' },
  ]) {
    const result = history(answer);
    assert.equal(result.status, 2, JSON.stringify(answer));
    assert.equal(result.output, '');
  }
  writeFileSync(join(root, '.git/shallow'), `${'1'.repeat(40)}\n`);
  assert.match(history({}).log, /requires a full checkout/u);
  assert.match(working({}).log, /requires a full checkout/u);
});

test('a working secret fails, and only the file for Slack has its place', (context) => {
  const { locations, working } = setUp(context);
  const result = working({ report: JSON.stringify(SECRET), status: 183 });
  assert.equal(result.status, 1);
  assert.equal(result.output, 'verified=1\n');
  assert.doesNotMatch(result.log, /settings|0123456|fake/u);
  assert.equal(
    readFileSync(locations, 'utf8'),
    'Example (fake****): demo/settings.txt, line 7, commit 0123456789ab\n',
  );
});

test('without a working secret the scan passes and leaves no place', (context) => {
  const { locations, working } = setUp(context);
  const result = working({});
  assert.equal(result.status, 0);
  assert.equal(result.output, 'verified=0\n');
  assert.equal(readFileSync(locations, 'utf8'), '');
});

test('a scan for working secrets that did not complete does not pass', (context) => {
  const { working } = setUp(context);
  for (const answer of [
    { status: 1 },
    { status: 183 },
    { log: '' },
    { log: '{"msg":"finished scanning","chunks":0}' },
    { report: 'not JSON' },
  ]) {
    assert.equal(working(answer).status, 2, JSON.stringify(answer));
  }
});

test('the queue of Dependabot has a count and the age of the oldest one', (context) => {
  const { queue } = setUp(context);
  const two = JSON.stringify([daysAgo(2), daysAgo(9)]);
  assert.equal(queue(two).output, 'open=2\noldest-days=9\n');
  assert.equal(queue('[]').output, 'open=0\noldest-days=\n');
  const failed = queue('', 1);
  assert.notEqual(failed.status, 0);
  assert.equal(failed.output, '');
});

test('the scanner to install is one that this repository knows', () => {
  const script = join(import.meta.dirname, 'install-scanner.sh');
  const { status, stderr } = spawnSync('bash', [script, 'other'], { encoding: 'utf8' });
  assert.equal(status, 2);
  assert.match(stderr, /No scanner has the name other/u);
});
