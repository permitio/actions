// The values a configuration can name, such as `{needs.build.result}`. It names a value instead
// of holding it, so no value can change the configuration.
import { readFileSync } from 'node:fs';

import { dayAfter } from '#slack-notify/days';
import { InputError, ShapeError } from '#slack-notify/errors';
import { ended, type Env, JOB_RESULTS, type JobResult, type RunContext } from '#slack-notify/run';
import { Shape } from '#slack-notify/shape';

export interface Scope {
  /** The jobs of the `needs` input, by their IDs. */
  readonly needs: Shape;
  /** The steps of the `steps` input, by their IDs. */
  readonly steps: Shape;
  /** What GitHub wrote about the event that started the run. */
  readonly event: Shape;
  readonly env: Env;
  readonly run: RunContext;
  readonly now: Date;
  /** The values that a message adds for its own texts, such as `release.version`. */
  readonly own?: Readonly<Record<string, string>>;
}

const PLACEHOLDER = /\{([a-z]+(?:\.[\w-]+)+)\}/gu;
const LATER = /^plus-(\d{1,3})-days$/u;
// The runner gives a step its inputs, the webhook among them, and its tokens in these variables.
// The others have a secret by their name, such as the access key that an earlier step exports.
const PRIVATE = /^(?:INPUT|ACTIONS)_|(?:TOKEN|SECRET|PASSWORD|_KEY|WEBHOOK|WEBHOOK_URL)$/iu;

/** The value of the `needs` or the `steps` input: `${{ toJSON(needs) }}`. */
export function parseContext(name: string, raw: string): Shape {
  const shape = Shape.parse(raw.trim() === '' ? '{}' : raw, name);
  if (!shape.isObject()) {
    throw new ShapeError(`${name} is not an object`);
  }
  return shape;
}

export function readEvent(env: Env): Shape {
  const path = env['GITHUB_EVENT_PATH'] ?? '';
  return Shape.parse(path === '' ? '{}' : readFileSync(path, 'utf8'), 'the event');
}

function jobResult(shape: Shape | null): JobResult {
  return shape === null ? 'skipped' : shape.oneOf(JOB_RESULTS);
}

/** How a job of the `needs` input ended. An ID the workflow did not pass is an error. */
export function resultOfJob(needs: Shape, id: string): JobResult {
  const job = needs.maybe(id);
  if (job === null) {
    throw new InputError(`needs has no job "${id}". Is it in the needs of the job that posts?`);
  }
  return jobResult(job.at('result'));
}

/** How a step ended. GitHub leaves out a step that the job did not reach, so it did not run. */
export function resultOfStep(steps: Shape, id: string): JobResult {
  return jobResult(steps.maybe(id)?.maybe('outcome') ?? null);
}

/** How a step of another job ended, from the output of that job that holds its outcome. */
export function resultInOutput(needs: Shape, id: string, output: string): JobResult {
  resultOfJob(needs, id);
  const outcome = needs.at(id).maybe('outputs')?.maybe(output) ?? null;
  return jobResult(outcome?.value === '' ? null : outcome);
}

function scalar(shape: Shape | null): string {
  if (shape === null) {
    return '';
  }
  return typeof shape.value === 'object'
    ? shape.fail('is not a single value')
    : String(shape.value);
}

function follow(shape: Shape, keys: readonly string[]): string {
  let current: Shape | null = shape;
  for (const key of keys) {
    current = current?.maybe(key) ?? null;
  }
  return scalar(current);
}

function fromJob(scope: Scope, keys: readonly string[]): string | null {
  const [id = '', property = '', name = ''] = keys;
  if (keys.length === 2 && property === 'result') {
    return resultOfJob(scope.needs, id);
  }
  if (keys.length === 2 && property === 'ended') {
    return ended(resultOfJob(scope.needs, id));
  }
  if (keys.length === 3 && property === 'outputs') {
    resultOfJob(scope.needs, id);
    // GitHub leaves out an output that the job did not set.
    return follow(scope.needs, [id, 'outputs', name]);
  }
  return null;
}

function fromStep(scope: Scope, keys: readonly string[]): string | null {
  const [id = '', property = '', name = ''] = keys;
  if (keys.length === 2 && property === 'outcome') {
    return resultOfStep(scope.steps, id);
  }
  if (keys.length === 2 && property === 'ended') {
    return ended(resultOfStep(scope.steps, id));
  }
  return keys.length === 3 && property === 'outputs'
    ? follow(scope.steps, [id, 'outputs', name])
    : null;
}

function fromRun(run: RunContext, keys: readonly string[]): string | null {
  const values: Readonly<Record<string, string>> = {
    url: run.runUrl,
    commit: run.sha.slice(0, 7),
    'commit-url': run.commitUrl,
    'repository-url': run.repoUrl,
  };
  const [name = ''] = keys;
  return keys.length === 1 && Object.hasOwn(values, name) ? (values[name] ?? null) : null;
}

function variable(env: Env, name: string): string | null {
  if (PRIVATE.test(name)) {
    return null;
  }
  return Object.hasOwn(env, name) ? (env[name] ?? '') : '';
}

function fromGitHub(scope: Scope, keys: readonly string[]): string | null {
  const [name = '', ...rest] = keys;
  if (name === 'event') {
    return follow(scope.event, rest);
  }
  const key = `GITHUB_${name.toUpperCase()}`;
  return rest.length === 0 && key in scope.env ? variable(scope.env, key) : null;
}

function fromDate(now: Date, keys: readonly string[]): string | null {
  const [name = ''] = keys;
  const days = name === 'today' ? 0 : Number(LATER.exec(name)?.[1] ?? Number.NaN);
  return keys.length === 1 && Number.isInteger(days) ? dayAfter(now, days) : null;
}

function find(scope: Scope, path: string): string | null {
  const [root = '', ...keys] = path.split('.');
  switch (root) {
    case 'needs': {
      return fromJob(scope, keys);
    }
    case 'steps': {
      return fromStep(scope, keys);
    }
    case 'github': {
      return fromGitHub(scope, keys);
    }
    case 'run': {
      return fromRun(scope.run, keys);
    }
    case 'date': {
      return fromDate(scope.now, keys);
    }
    case 'env': {
      return keys.length === 1 ? variable(scope.env, keys[0] ?? '') : null;
    }
    default: {
      return scope.own?.[path] ?? null;
    }
  }
}

/** The value that `path` names, such as `needs.build.outputs.version`. */
function lookUp(scope: Scope, path: string): string {
  const value = find(scope, path);
  if (value === null) {
    throw new InputError(`{${path}} names nothing that a message can use.`);
  }
  return value;
}

/** `template` with each placeholder replaced by what `show` makes of its value. */
export function fill(
  scope: Scope,
  template: string,
  show: (value: string, offset: number) => string,
): string {
  return template.replaceAll(PLACEHOLDER, (_match, path: string, offset: number) =>
    show(lookUp(scope, path), offset),
  );
}

/** `template` with its values as they are: for a path, a count or a tag, never for a message. */
export function plain(scope: Scope, template: string): string {
  return fill(scope, template, (value) => value);
}
