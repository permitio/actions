import { type Block, context } from '#slack-notify/blocks';
import { InputError } from '#slack-notify/errors';
import { codeSpan } from '#slack-notify/text';

export const JOB_RESULTS = ['success', 'failure', 'cancelled', 'skipped'] as const;
export type JobResult = (typeof JOB_RESULTS)[number];

export interface RunContext {
  readonly repo: string;
  /** The name of the branch or the tag. */
  readonly ref: string;
  readonly refType: 'branch' | 'tag';
  readonly sha: string;
  readonly runUrl: string;
  readonly commitUrl: string;
  /** `https://github.com/owner/name`. */
  readonly repoUrl: string;
}

/** The branch or tag, the commit and the run, as the closing line of every message. */
export function footer(run: RunContext): Block {
  return context(
    `${run.refType === 'tag' ? 'Tag' : 'Branch'} ${codeSpan(run.ref)} · ` +
      `Commit <${run.commitUrl}|${run.sha.slice(0, 7)}> · ` +
      `<${run.runUrl}|View the run>`,
  );
}

export type Env = Readonly<Record<string, string | undefined>>;

function required(env: Env, name: string): string {
  const value = env[name];
  if (value === undefined || value === '') {
    throw new InputError(`${name} is not set.`);
  }
  return value;
}

function matching(env: Env, name: string, pattern: RegExp): string {
  const value = required(env, name);
  if (!pattern.test(value)) {
    throw new InputError(`${name} is not in the expected form.`);
  }
  return value;
}

const ENDED: Readonly<Record<JobResult, string>> = {
  success: 'passed',
  failure: 'failed',
  cancelled: 'was cancelled',
  skipped: 'did not run',
};

/** How a job or step ended, in words that follow its name: "the audit job failed". */
export function ended(result: JobResult): string {
  return ENDED[result];
}

export function parseHttps(raw: string): URL | null {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

/** The run, from the variables the runner sets. */
export function runContext(env: Env): RunContext {
  const server = required(env, 'GITHUB_SERVER_URL');
  if (parseHttps(server) === null) {
    throw new InputError('GITHUB_SERVER_URL is not an https URL.');
  }
  const repo = matching(env, 'GITHUB_REPOSITORY', /^[\w.-]+\/[\w.-]+$/u);
  const runId = matching(env, 'GITHUB_RUN_ID', /^\d+$/u);
  const sha = matching(env, 'GITHUB_SHA', /^[0-9a-f]{40}$/u);
  const ref = required(env, 'GITHUB_REF_NAME');
  const repoUrl = `${server.replace(/\/+$/u, '')}/${repo}`;
  return {
    repo,
    ref,
    refType: env['GITHUB_REF_TYPE'] === 'tag' ? 'tag' : 'branch',
    sha,
    repoUrl,
    runUrl: `${repoUrl}/actions/runs/${runId}`,
    commitUrl: `${repoUrl}/commit/${sha}`,
  };
}
