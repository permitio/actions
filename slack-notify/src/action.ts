import { validatePayload } from '#slack-notify/blocks';
import {
  InputError,
  RefusedError,
  ShapeError,
  SlackFormatError,
  SlackPostError,
  WebhookError,
} from '#slack-notify/errors';
import { compose, type Message, type MessageContext, type Post } from '#slack-notify/message';
import {
  addSummary,
  annotation,
  choice,
  flag,
  input,
  readReport,
  setOutput,
} from '#slack-notify/runner';
import { MESSAGES } from '#slack-notify/messages';
import { parseWebhookUrl, type PostOptions, postToSlack } from '#slack-notify/post';
import { type Env, runContext } from '#slack-notify/run';
import { runFailed } from '#slack-notify/run-failed';
import { parseContext, readEvent } from '#slack-notify/scope';
import { Shape } from '#slack-notify/shape';

interface Runtime extends PostOptions {
  readonly env: Env;
  readonly now: Date;
  readonly log: (line: string) => void;
}

/** Slack takes this much, as far as others have measured it. */
const SHORT_CHARS = 10_000;

interface Options {
  readonly jobSummary: boolean;
  readonly dryRun: boolean;
  readonly withoutWebhook: 'error' | 'warning';
}

function readOptions(env: Env): Options {
  return {
    jobSummary: flag(env, 'job-summary'),
    dryRun: flag(env, 'dry-run'),
    withoutWebhook:
      choice(env, 'if-no-webhook', ['error', 'warn']) === 'warn' ? 'warning' : 'error',
  };
}

/** For the notice that there is no message: an option that cannot be read must not stop it. */
function noticeOptions(env: Env): Options {
  const dryRun = !['', 'false'].includes(input(env, 'dry-run'));
  return { jobSummary: false, dryRun, withoutWebhook: 'error' };
}

function messageContext({ env, now }: Runtime): MessageContext {
  return {
    scope: {
      needs: parseContext('needs', input(env, 'needs')),
      steps: parseContext('steps', input(env, 'steps')),
      event: readEvent(env),
      env,
      run: runContext(env),
      now,
    },
    readFile: (path) => readReport(env, path),
  };
}

function readConfig(env: Env, context: MessageContext): Shape {
  const inline = input(env, 'config');
  const path = input(env, 'config-file');
  if ((inline === '') === (path === '')) {
    throw new InputError('Set one of the config and the config-file inputs.');
  }
  if (path === '') {
    return Shape.parse(inline, 'config');
  }
  const file = context.readFile(path);
  if (file.state !== 'read') {
    const why = file.state === 'unreadable' ? `: ${file.why}` : '';
    throw new InputError(`The file of the config-file input is ${file.state}${why}.`);
  }
  return Shape.parse(file.content, 'config');
}

function build(runtime: Runtime): Message {
  const { env } = runtime;
  const name = input(env, 'message');
  const buildMessage = Object.hasOwn(MESSAGES, name) ? MESSAGES[name] : undefined;
  if (buildMessage === undefined) {
    const known = Object.keys(MESSAGES).join(', ');
    throw new InputError(`The message input is not one of ${known}.`);
  }
  const context = messageContext(runtime);
  return buildMessage(readConfig(env, context), context);
}

/** Only the texts that this action wrote: any other error could hold a part of a report. */
function describe(error: unknown): string {
  if (
    error instanceof InputError ||
    error instanceof ShapeError ||
    error instanceof SlackFormatError ||
    error instanceof SlackPostError
  ) {
    return error.message;
  }
  return `an unexpected ${error instanceof Error ? error.name : typeof error}`;
}

/** A fork and a pull request get no secrets, so a missing webhook is what they expect. */
function expectsNoWebhook(env: Env): boolean {
  const event = env['GITHUB_EVENT_NAME'] ?? '';
  // That event runs the workflow of the base branch, with its secrets.
  if (event.startsWith('pull_request') && event !== 'pull_request_target') {
    return true;
  }
  try {
    return readEvent(env).maybe('repository')?.maybe('fork')?.value === true;
  } catch {
    return false;
  }
}

/** Says that there is no webhook and returns the exit code. */
function withoutWebhook({ env, log }: Runtime, message: Post, options: Options): number {
  const level = expectsNoWebhook(env) ? 'notice' : options.withoutWebhook;
  const { what, whenNotPosted } = message;
  const why = `The webhook-url input is empty, so ${what} was not posted.`;
  const text = `${why} ${whenNotPosted?.text ?? ''}`;
  setOutput(env, 'outcome', 'not-configured');
  log(annotation(level, 'Slack not configured', text.trim()));
  if (options.jobSummary) {
    addSummary(env, `\n${why} ${whenNotPosted?.markdown ?? ''}`.trimEnd());
  }
  return level === 'error' ? 1 : 0;
}

/**
 * Slack has a limit for the text of all blocks that it does not document. A message that it refuses
 * is posted once more with less of its lists, unless it is a short one.
 */
async function postOrShorten(runtime: Runtime, url: URL, { content }: Post): Promise<void> {
  const payload = compose(content);
  try {
    await postToSlack(url, payload, runtime);
  } catch (error) {
    const shorter = compose(content, SHORT_CHARS);
    const isShort = JSON.stringify(shorter) === JSON.stringify(payload);
    if (!(error instanceof RefusedError) || isShort) {
      throw error;
    }
    await postToSlack(url, shorter, runtime);
    const text = `${error.message} A shorter one was posted.`;
    runtime.log(annotation('warning', 'Slack message shortened', text));
  }
}

function warnOf({ log }: Runtime, gaps: readonly string[] = []): void {
  for (const gap of gaps) {
    log(annotation('warning', 'No full result', `${gap}.`));
  }
}

/** Posts a message, or says why it does not, and returns the exit code. */
async function deliver(runtime: Runtime, message: Post, options: Options): Promise<number> {
  const { env, log } = runtime;
  // Before the outputs, which must not tell of a message that Slack cannot take.
  const payload = validatePayload(compose(message.content));
  setOutput(env, 'level', message.level);
  setOutput(env, 'complete', String(message.complete));
  warnOf(runtime, message.gaps);
  if (options.jobSummary) {
    addSummary(env, message.summary ?? '');
  }
  if (options.dryRun) {
    setOutput(env, 'outcome', 'dry-run');
    const { preview } = message;
    const shown = preview === undefined ? payload : validatePayload(compose(preview));
    setOutput(env, 'payload', JSON.stringify(shown));
    log(`This is a dry run, so ${message.what} was not posted.`);
    return 0;
  }
  const webhook = input(env, 'webhook-url').split('\n')[0]?.trim() ?? '';
  if (webhook === '') {
    return withoutWebhook(runtime, message, options);
  }
  const url = parseWebhookUrl(webhook);
  if (url === null) {
    throw new WebhookError(
      'The webhook-url input is not an https://hooks.slack.com/services/ URL.',
    );
  }
  await postOrShorten(runtime, url, message);
  setOutput(env, 'outcome', 'posted');
  log(`Posted ${message.what} to Slack.`);
  return 0;
}

function failure(error: unknown, before = ''): string {
  const title = error instanceof SlackPostError ? 'Slack post failed' : 'Slack message not built';
  return annotation('error', title, `${before}${describe(error)}`);
}

/** Posts that there is no message, unless the webhook is what is wrong. */
async function postFailure(runtime: Runtime, cause: unknown): Promise<void> {
  if (cause instanceof WebhookError) {
    return;
  }
  const { env, log } = runtime;
  try {
    await deliver(runtime, runFailed(env, describe(cause)), noticeOptions(env));
  } catch (error) {
    log(failure(error, 'The notice about this failure was not posted either: '));
  }
}

/** Runs the action and returns its exit code. */
export async function run(runtime: Runtime): Promise<number> {
  const { env, log } = runtime;
  try {
    const options = readOptions(env);
    const message = build(runtime);
    if (message.kind === 'post') {
      return await deliver(runtime, message, options);
    }
    setOutput(env, 'outcome', 'nothing');
    const { gaps = [], why } = message;
    setOutput(env, 'level', gaps.length === 0 ? 'ok' : 'notice');
    setOutput(env, 'complete', String(gaps.length === 0));
    warnOf(runtime, gaps);
    log(why);
    return 0;
  } catch (error) {
    log(failure(error));
    await postFailure(runtime, error);
    setOutput(env, 'outcome', 'failed');
    return 1;
  }
}
