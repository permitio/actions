// The option `repository`, which every message has, in each of them.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { SlackPayload } from '#slack-notify/blocks';
import { MESSAGES } from '#slack-notify/messages';
import { type Outcome, runAction, SHA, shownText } from '#slack-notify-test/fakes';

type Context = Parameters<typeof runAction>[0];

const OTHER_SHA = 'fedcba9876543210fedcba9876543210fedcba98';
const RUN_LINK = '<https://github.com/octo/example/actions/runs/42|View the run>';
const OWN_COMMIT = `Commit <https://github.com/octo/example/commit/${SHA}|0123456>`;
const OTHER_BRANCH = 'Branch <https://github.com/octo/app/tree/next|`next`>';
const OTHER_COMMIT = `Commit <https://github.com/octo/app/commit/${OTHER_SHA}|fedcba9>`;

/** A configuration of each message that posts something when the job `main` failed. */
const CONFIGS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  checks: { title: 'CI' },
  notice: { text: 'The deployment is done.' },
  release: { name: 'demo', tag: 'v1.2.3' },
  'security-scan': {
    title: 'Weekly scan',
    parts: [{ type: 'job', title: 'Types', job: 'main' }],
  },
  sweep: { job: 'main', 'max-age-hours': 6, guide: 'https://example.com/guide' },
  'verified-secrets': { file: 'places', count: '1' },
};

async function dryRun(context: Context, message: string, options: object): Promise<Outcome> {
  return await runAction(context, {
    inputs: {
      message,
      config: JSON.stringify({ ...CONFIGS[message], ...options }),
      needs: '{"main": {"result": "failure"}}',
      'dry-run': 'true',
    },
    files: { places: 'Demo: src/app.ts, line 7' },
  });
}

function lastLine({ lines, outputs }: Outcome): string {
  assert.ok(outputs['payload'], lines.join('\n'));
  return (
    shownText(JSON.parse(outputs['payload']) as SlackPayload)
      .split('\n')
      .at(-1) ?? ''
  );
}

for (const message of Object.keys(MESSAGES)) {
  void test(`The last line of ${message} can be about another repository`, async (context) => {
    const own = await dryRun(context, message, {});
    assert.equal(lastLine(own), `Branch \`main\` · ${OWN_COMMIT} · ${RUN_LINK}`);
    const other = await dryRun(context, message, {
      repository: 'octo/app',
      branch: 'next',
      commit: OTHER_SHA,
    });
    assert.equal(other.code, 0, other.lines.join('\n'));
    assert.equal(lastLine(other), `${OTHER_BRANCH} · ${OTHER_COMMIT} · ${RUN_LINK}`);
  });

  void test(`A wrong repository of ${message} is an error`, async (context) => {
    const cases: readonly (readonly [object, string])[] = [
      [{ repository: 'app', commit: OTHER_SHA }, 'is not in the form owner/name.'],
      [{ repository: 'octo/app', branch: 'next' }, 'needs the commit option too.'],
    ];
    for (const [options, problem] of cases) {
      const { code, lines, outputs } = await dryRun(context, message, options);
      assert.deepEqual([code, outputs['outcome']], [1, 'failed']);
      assert.ok(lines[0]?.endsWith(`::config.repository ${problem}`), lines[0]);
    }
  });
}
