// The security of the workflows depends on these facts.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

interface Step {
  readonly id?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly run?: string;
  readonly uses?: string;
  readonly with?: Readonly<Record<string, unknown>>;
}

interface Job {
  readonly if?: string;
  readonly name: string;
  readonly needs?: readonly string[];
  readonly outputs?: Readonly<Record<string, string>>;
  readonly permissions: Readonly<Record<string, string>>;
  readonly steps: readonly Step[];
  readonly 'timeout-minutes': number;
}

interface Workflow {
  readonly jobs: Readonly<Record<string, Job>>;
  readonly on: Readonly<Record<string, unknown>>;
  readonly permissions: Readonly<Record<string, string>>;
}

const FOLDER = join(import.meta.dirname, '../workflows');

function read<T>(file: string): T {
  const yaml = execFileSync('yq', ['-o=json', '.', join(FOLDER, file)], { encoding: 'utf8' });
  return JSON.parse(yaml) as T;
}

const workflows = readdirSync(FOLDER).map((file) => ({ file, ...read<Workflow>(file) }));
const jobs = workflows.flatMap((workflow) =>
  Object.entries(workflow.jobs).map(([id, job]) => ({ where: `${workflow.file}: ${id}`, job })),
);
const ci = read<Workflow>('ci.yml');

test('no trigger gives a pull request from outside more rights', () => {
  for (const { file, on } of workflows) {
    for (const event of ['pull_request_target', 'workflow_run', 'issue_comment']) {
      assert.ok(!(event in on), `${file} runs on ${event}`);
    }
  }
});

test('every job names its rights and none can write', () => {
  for (const { file, permissions } of workflows) {
    assert.deepEqual(permissions, {}, file);
  }
  for (const { where, job } of jobs) {
    const access = Object.values(job.permissions);
    assert.ok(
      access.every((right) => right === 'read'),
      where,
    );
  }
});

test('every action is one of GitHub or this repository, and every job ends', () => {
  for (const { where, job } of jobs) {
    assert.ok(job['timeout-minutes'] <= 15, where);
    for (const { uses } of job.steps) {
      if (uses !== undefined) {
        assert.match(uses, /^(?:actions\/[\w-]+@[0-9a-f]{40}|\$\/[\w-]+)$/u, where);
      }
    }
  }
});

test('every input for an action of this repository exists', () => {
  for (const { where, job } of jobs) {
    for (const { uses, with: options } of job.steps) {
      if (uses?.startsWith('$/') === true) {
        const { inputs } = read<{ inputs: object }>(`../../${uses.slice(2)}/action.yml`);
        const unknown = Object.keys(options ?? {}).filter((name) => !(name in inputs));
        assert.deepEqual(unknown, [], where);
      }
    }
  }
});

test('this repository tells Slack of each job that fails', () => {
  const main = join(FOLDER, '../../slack-notify/src/main.ts');
  const posts = jobs.flatMap(({ where, job }) =>
    job.steps
      .filter(({ uses, id }) => uses === '$/slack-notify' && id === 'post')
      .map(({ with: options }) => ({ where, needs: job.needs ?? [], options })),
  );
  assert.deepEqual(
    posts.map(({ where }) => where),
    ['ci.yml: alert', 'security.yml: notify'],
  );
  const runs = posts.flatMap((post) => post.needs.map((failed) => ({ ...post, failed })));
  for (const { where, needs, options, failed } of runs) {
    const inputs = { 'if-no-webhook': 'error', ...options, 'dry-run': true };
    const results = needs.map((id) => [
      id,
      { result: id === failed ? 'failure' : 'success', outputs: {} },
    ]);
    const { status, stdout } = spawnSync('node', [main], {
      encoding: 'utf8',
      env: {
        ...Object.fromEntries(
          Object.entries(inputs).map(([name, value]) => [
            `INPUT_${name.toUpperCase()}`,
            String(value),
          ]),
        ),
        PATH: process.env['PATH'],
        GITHUB_REPOSITORY: 'octo/example',
        GITHUB_REF_NAME: 'main',
        GITHUB_RUN_ID: '42',
        GITHUB_SHA: '0'.repeat(40),
        GITHUB_SERVER_URL: 'https://github.com',
        INPUT_NEEDS: JSON.stringify(Object.fromEntries(results)),
        INPUT_STEPS: '{}',
      },
    });
    assert.equal(status, 0, `${where}: ${stdout}`);
    assert.match(stdout, /^This is a dry run/mu, `${where}: ${failed}`);
  }
});

test('the message about the scan knows whether the places of the secrets were posted', () => {
  const { trufflehog, notify } = read<Workflow>('security.yml').jobs;
  const post = trufflehog?.steps.find(({ with: options }) => options?.['message'] !== undefined);
  assert.equal(trufflehog?.outputs?.['locations'], `\${{ steps.${post?.id}.outcome }}`);
  const config = notify?.steps.find(({ id }) => id === 'post')?.with?.['config'];
  assert.match(String(config), /"locations": "\{needs\.trufflehog\.outputs\.locations\}"/u);
});

test('no checkout leaves a token behind', () => {
  for (const { where, job } of jobs) {
    for (const { uses, with: options } of job.steps) {
      if (uses?.startsWith('actions/checkout@')) {
        assert.equal(options?.['persist-credentials'], false, where);
      }
    }
  }
});

test('the required check waits for every other job of a pull request', () => {
  const others = Object.entries(ci.jobs)
    .filter(([id, job]) => id !== 'gate' && !job.needs?.includes('gate'))
    .map(([id]) => id);
  assert.deepEqual([...(ci.jobs['gate']?.needs ?? [])].toSorted(), others.toSorted());
  assert.equal(ci.jobs['gate']?.name, 'CI');
  assert.equal(ci.jobs['gate']?.if, 'always()');
});

function gate(results: Readonly<Record<string, string>>): number | null {
  const needs = Object.fromEntries(
    Object.entries(results).map(([name, result]) => [name, { result, outputs: {} }]),
  );
  const script = ci.jobs['gate']?.steps[0]?.run ?? '';
  return spawnSync('bash', ['-euo', 'pipefail', '-c', script], {
    env: { PATH: process.env['PATH'], JOBS: JSON.stringify(needs) },
  }).status;
}

test('CI passes only when every job passed', () => {
  assert.equal(gate({ hooks: 'success', runtime: 'success' }), 0);
  for (const result of ['failure', 'cancelled', 'skipped']) {
    assert.notEqual(gate({ hooks: 'success', runtime: result }), 0, result);
  }
  assert.notEqual(gate({}), 0);
});
