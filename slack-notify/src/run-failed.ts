import { EMOJI, type Post } from '#slack-notify/message';
import { ended, type Env, footer, runContext } from '#slack-notify/run';
import { parseContext, resultOfJob } from '#slack-notify/scope';
import { escapeMrkdwn, oneLine } from '#slack-notify/text';

const MAX_JOBS = 20;

/** `audit failed, publish did not run`, as far as the needs input can be read. */
function jobs(env: Env): string {
  try {
    const needs = parseContext('needs', env['INPUT_NEEDS'] ?? '');
    return needs
      .entries()
      .slice(0, MAX_JOBS)
      .map(([id]) => `${escapeMrkdwn(id)} ${ended(resultOfJob(needs, id))}`)
      .join(', ');
  } catch {
    return '';
  }
}

/** Stands in for a message that could not be built, so that a channel never waits in vain. */
export function runFailed(env: Env, why: string): Post {
  const run = runContext(env);
  const workflow = oneLine(env['GITHUB_WORKFLOW'] ?? '') || 'a workflow';
  const title = `${run.repo}: ${workflow} could not report its result`;
  const results = jobs(env);
  return {
    kind: 'post',
    what: 'the notice that this run could not report its result',
    level: 'alert',
    complete: false,
    content: {
      header: `${EMOJI.alert} ${title}`,
      text: `${EMOJI.alert} ${escapeMrkdwn(title, 300)}.`,
      opening: [
        `There is no result, which is not a clean one. The reason: ${escapeMrkdwn(why, 500)}`,
        ...(results === '' ? [] : [`*Jobs*: ${results}.`]),
      ],
      footer: footer(run),
    },
  };
}
