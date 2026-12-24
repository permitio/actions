// A configuration that worked with 1.0.0 gives the same message, byte for byte. The file has what
// that release answered to each example of its documentation, and to other refs in each message.
// In a checkout of v1.0.0 this test passes too, which shows that the file is right.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { runAction } from '#slack-notify-test/fakes';

type Texts = Readonly<Record<string, string>>;

interface Run {
  readonly name: string;
  readonly inputs: Texts;
  readonly env?: Texts;
  readonly files?: Texts;
  readonly code: number;
  readonly lines: readonly string[];
  readonly outputs: Texts;
  readonly summary?: string;
}

const FILE = new URL('released-1.0.0.json', import.meta.url);
const { event, runs } = JSON.parse(readFileSync(FILE, 'utf8')) as {
  readonly event: unknown;
  readonly runs: readonly Run[];
};

for (const { name, inputs, env = {}, files = {}, summary = '', ...expected } of runs) {
  void test(`As in 1.0.0: ${name}`, async (context) => {
    const outcome = await runAction(context, {
      inputs: { ...inputs, 'dry-run': 'true' },
      env,
      event,
      files,
    });
    const { code, lines, outputs } = outcome;
    assert.deepEqual({ code, lines, outputs }, expected);
    assert.equal(outcome.summary, summary);
  });
}
