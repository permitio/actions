// An invented run of octo/example, and a runtime that records what the action would do.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';

import { run } from '#slack-notify/action';
import type { SlackPayload } from '#slack-notify/blocks';
import type { MessageContext, ReportFile } from '#slack-notify/message';
import { type Env, type RunContext, runContext } from '#slack-notify/run';
import type { Scope } from '#slack-notify/scope';
import { Shape } from '#slack-notify/shape';

export const SHA = '0123456789abcdef0123456789abcdef01234567';
/** Its last word shows a leak: nothing that the action writes may have it. */
export const WEBHOOK = 'https://hooks.slack.com/services/T000/B000/planted';
export const NOW = new Date('2027-01-10T06:00:00Z');

/** What the runner sets for a scheduled run on main. */
export const RUN_ENV: Env = {
  GITHUB_ACTOR: 'octocat',
  GITHUB_EVENT_NAME: 'schedule',
  GITHUB_REF_NAME: 'main',
  GITHUB_REF_TYPE: 'branch',
  GITHUB_REPOSITORY: 'octo/example',
  GITHUB_RUN_ID: '42',
  GITHUB_SERVER_URL: 'https://github.com',
  GITHUB_SHA: SHA,
  GITHUB_WORKFLOW: 'Nightly',
};

export const RUN: RunContext = runContext(RUN_ENV);

export interface Given {
  readonly needs?: unknown;
  readonly steps?: unknown;
  readonly event?: unknown;
  /** Changes to {@link RUN_ENV}. */
  readonly env?: Env;
  /** The content of each file, or why it cannot be read. */
  readonly files?: Readonly<Record<string, string | { readonly why: string }>>;
}

export function scopeOf(given: Given = {}): Scope {
  const { needs = {}, steps = {}, event = {} } = given;
  const env = { ...RUN_ENV, ...given.env };
  return {
    needs: new Shape(needs, 'needs'),
    steps: new Shape(steps, 'steps'),
    event: new Shape(event, 'the event'),
    env,
    run: runContext(env),
    now: NOW,
  };
}

/** What a message or a part gets. */
export function messageContext(given: Given = {}): MessageContext {
  return {
    scope: scopeOf(given),
    readFile: (path): ReportFile => {
      const file = given.files?.[path];
      if (file === undefined) {
        return { state: 'missing' };
      }
      return typeof file === 'string'
        ? { state: 'read', content: file }
        : { state: 'unreadable', why: file.why };
    },
  };
}

export type Answer = () => Response;

export function answer(status: number, body = '', headers: Record<string, string> = {}): Answer {
  return () => new Response(body, { status, headers });
}

export function failing(error: unknown): Answer {
  return () => {
    throw error;
  };
}

export interface Setup {
  /** The inputs by their names. Without the webhook-url, message and config of a small notice. */
  readonly inputs?: Readonly<Record<string, string>>;
  /** Changes to {@link RUN_ENV}; undefined takes a variable away. */
  readonly env?: Env;
  readonly event?: unknown;
  /** The files of the workspace. */
  readonly files?: Readonly<Record<string, string>>;
  /** What Slack answers, in order; the last one again for every further request. */
  readonly answers?: readonly Answer[];
}

export interface Outcome {
  readonly code: number;
  readonly lines: readonly string[];
  readonly requests: readonly { readonly url: string; readonly init: RequestInit }[];
  /** The body of each request. */
  readonly posts: readonly SlackPayload[];
  readonly waits: readonly number[];
  readonly outputs: Readonly<Record<string, string>>;
  readonly summary: string;
}

/** The value of each output as the runner reads the file: the last one of a name counts. */
function readOutputs(file: string): Readonly<Record<string, string>> {
  const pairs = readFileSync(file, 'utf8').matchAll(
    /^(?<name>[a-z]+)<<(?<end>\S+)\n(?<value>[\s\S]*?)\n\k<end>$/gmu,
  );
  return Object.fromEntries(
    Array.from(pairs, ({ groups }) => [groups?.['name'] ?? '', groups?.['value'] ?? '']),
  );
}

/** Runs the action as a step of a job would, with a Slack that answers as told. */
export async function runAction(context: TestContext, setup: Setup = {}): Promise<Outcome> {
  const { answers = [answer(200, 'ok')], env = {}, event = {}, files = {}, inputs = {} } = setup;
  const root = mkdtempSync(join(tmpdir(), 'slack-notify-'));
  context.after(() => rmSync(root, { recursive: true }));
  const path = (name: string): string => join(root, name);
  for (const [name, content] of Object.entries({
    ...files,
    'event.json': JSON.stringify(event),
    outputs: '',
    summary: '',
  })) {
    writeFileSync(path(name), content);
  }
  const given = {
    'webhook-url': WEBHOOK,
    message: 'notice',
    config: '{"text": "The nightly build failed."}',
    ...inputs,
  };
  const lines: string[] = [];
  const waits: number[] = [];
  const requests: { url: string; init: RequestInit }[] = [];
  const code = await run({
    env: {
      ...RUN_ENV,
      GITHUB_EVENT_PATH: path('event.json'),
      GITHUB_OUTPUT: path('outputs'),
      GITHUB_STEP_SUMMARY: path('summary'),
      GITHUB_WORKSPACE: root,
      ...Object.fromEntries(
        Object.entries(given).map(([name, value]) => [`INPUT_${name.toUpperCase()}`, value]),
      ),
      ...env,
    },
    now: NOW,
    fetch: async (url, init) => {
      requests.push({ url: url.href, init });
      const next = answers[Math.min(requests.length, answers.length) - 1];
      return next === undefined ? new Response('ok') : next();
    },
    sleep: async (ms) => {
      waits.push(ms);
    },
    log: (line) => {
      lines.push(line);
    },
  });
  return {
    code,
    lines,
    requests,
    posts: requests.map(({ init }) => JSON.parse(String(init.body)) as SlackPayload),
    waits,
    outputs: readOutputs(path('outputs')),
    summary: readFileSync(path('summary'), 'utf8'),
  };
}

/** Every mrkdwn and plain text of the blocks, one per line. */
export function shownText({ blocks }: SlackPayload): string {
  return blocks
    .flatMap((block) => {
      if (block.type === 'context') {
        return block.elements.map(({ text }) => text);
      }
      return 'fields' in block ? block.fields.map(({ text }) => text) : [block.text.text];
    })
    .join('\n');
}
