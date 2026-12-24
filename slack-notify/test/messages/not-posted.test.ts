import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { runAction } from '#slack-notify-test/fakes';

describe('verified-secrets without a webhook', () => {
  it('says in the log how to see the places, and never the places', async (context) => {
    const config = { file: 'places', 'when-not-posted': 'Run demo-secrets in a clone.' };
    const { code, lines, requests } = await runAction(context, {
      files: { places: 'Demo: src/app.ts, line 7' },
      inputs: {
        'webhook-url': '',
        message: 'verified-secrets',
        config: JSON.stringify(config),
        'if-no-webhook': 'warn',
      },
    });
    assert.equal(code, 0);
    assert.equal(requests.length, 0);
    assert.deepEqual(lines, [
      '::warning title=Slack not configured::The webhook-url input is empty, so where the ' +
        'verified secrets are was not posted. Run demo-secrets in a clone.',
    ]);
  });
});
