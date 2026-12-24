import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';

import { context, type SlackPayload } from '#slack-notify/blocks';
import { SlackFormatError, SlackPostError, WebhookError } from '#slack-notify/errors';
import { parseWebhookUrl, postToSlack } from '#slack-notify/post';
import { answer, type Answer, failing, WEBHOOK } from '#slack-notify-test/fakes';

const PAYLOAD: SlackPayload = {
  text: 'A text',
  blocks: [context('A block')],
  unfurl_links: false,
  unfurl_media: false,
};

interface Posted {
  readonly error: unknown;
  readonly requests: readonly { readonly url: URL; readonly init: RequestInit }[];
  readonly waits: readonly number[];
}

/** Posts to a Slack that gives `answers` in order, and the last one again after them. */
async function post(answers: readonly Answer[], payload = PAYLOAD): Promise<Posted> {
  const requests: { url: URL; init: RequestInit }[] = [];
  const waits: number[] = [];
  let error: unknown = null;
  try {
    await postToSlack(new URL(WEBHOOK), payload, {
      fetch: async (url, init) => {
        requests.push({ url, init });
        const next = answers[Math.min(requests.length, answers.length) - 1];
        assert.ok(next !== undefined);
        return next();
      },
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
  } catch (error_) {
    error = error_;
  }
  return { error, requests, waits };
}

test('only an incoming webhook of Slack is one', () => {
  assert.equal(parseWebhookUrl(WEBHOOK)?.href, WEBHOOK);
  const path = 'services/T000/B000/planted';
  for (const raw of [
    '',
    'planted',
    `http://hooks.slack.com/${path}`,
    `https://hooks.slack.com:443/${path}`,
    `https://hooks.slack.com:8443/${path}`,
    `https://user:pass@hooks.slack.com/${path}`,
    `https://hooks.slack.com@evil.example/${path}`,
    `https://hooks.slack.com.evil.example/${path}`,
    `https://evil.example/hooks.slack.com/${path}`,
    `https://HOOKS.slack.com/${path}`,
    `https://slack.com/${path}`,
    `//hooks.slack.com/${path}`,
    'https://hooks.slack.com/',
    'https://hooks.slack.com/services/',
    'https://hooks.slack.com/workflows/T000/planted',
    `https://hooks.slack.com/${path}?a=1`,
    `https://hooks.slack.com/${path}#a`,
    `https://hooks.slack.com/${path}/%2e%2e`,
    `https://hooks.slack.com/services/../api`,
    `https://hooks.slack.com/services/T000 /planted`,
    `${WEBHOOK}\n${WEBHOOK}`,
    ` ${WEBHOOK}`,
  ]) {
    assert.equal(parseWebhookUrl(raw), null, JSON.stringify(raw));
  }
});

test('a post is one request that follows no redirect and ends in time', async () => {
  const { error, requests, waits } = await post([answer(200, 'ok')]);
  assert.equal(error, null);
  assert.equal(requests.length, 1);
  assert.deepEqual(waits, []);
  const [{ url, init } = assert.fail('no request')] = requests;
  assert.equal(url.href, WEBHOOK);
  assert.equal(init.method, 'POST');
  assert.equal(init.redirect, 'error');
  assert.deepEqual(init.headers, { 'Content-Type': 'application/json' });
  assert.ok(init.signal instanceof AbortSignal);
  assert.deepEqual(JSON.parse(String(init.body)), PAYLOAD);
});

test('a message that is not valid is not sent', async () => {
  const { error, requests } = await post([answer(200)], { ...PAYLOAD, text: '<!here>' });
  assert.ok(error instanceof SlackFormatError);
  assert.equal(requests.length, 0);
});

test('a refusal is final and says whether the webhook or the message is wrong', async () => {
  const webhook = 'Check the secret that the webhook-url input gets.';
  const message = 'Slack refused the message itself, not the webhook.';
  const cases: readonly (readonly [number, string, string])[] = [
    [400, 'invalid_payload', `Slack answered 400 (invalid_payload). ${message}`],
    [400, 'no_service_id', `Slack answered 400 (no_service_id). ${webhook}`],
    [401, '', `Slack answered 401. ${webhook}`],
    [403, 'invalid_token\n', `Slack answered 403 (invalid_token). ${webhook}`],
    [404, 'no_service', `Slack answered 404 (no_service). ${webhook}`],
    [410, 'channel_is_archived', `Slack answered 410 (channel_is_archived). ${webhook}`],
    [408, '', `Slack answered 408. ${message}`],
    [413, `<p>${WEBHOOK}</p>`, `Slack answered 413. ${message}`],
  ];
  for (const [status, body, text] of cases) {
    const { error, requests, waits } = await post([answer(status, body)]);
    assert.ok(error instanceof SlackPostError);
    assert.equal(error.message, text);
    assert.equal(error instanceof WebhookError, text.endsWith(webhook), text);
    assert.equal(requests.length, 1);
    assert.deepEqual(waits, []);
  }
});

test('an answer that is not the ok of Slack is not a delivery', async () => {
  const webhook = 'Check the secret that the webhook-url input gets.';
  for (const [body, code] of [
    ['', ''],
    ['invalid', ' (invalid)'],
    [`<p>${WEBHOOK}</p>`, ''],
  ] as const) {
    const { error, requests } = await post([answer(200, body)]);
    assert.ok(error instanceof WebhookError, body);
    assert.equal(error.message, `Slack answered 200${code} in place of "ok". ${webhook}`);
    assert.equal(requests.length, 1);
  }
  assert.equal((await post([answer(200, 'ok\n')])).error, null);
});

test('an answer that breaks off is a delivery, as another try could post twice', async () => {
  const broken = new ReadableStream({
    start(controller) {
      controller.error(new TypeError('terminated'));
    },
  });
  const { error, requests } = await post([() => new Response(broken)]);
  assert.equal(error, null);
  assert.equal(requests.length, 1);
});

test('a server error is tried three times', async () => {
  const { error, requests, waits } = await post([answer(503, 'busy', { 'retry-after': '9' })]);
  assert.ok(error instanceof SlackPostError && !(error instanceof WebhookError));
  assert.equal(error.message, 'Slack answered 503 (busy), after 3 attempts.');
  assert.equal(requests.length, 3);
  assert.deepEqual(waits, [2000, 4000]);
});

test('a later attempt can succeed', async () => {
  const { error, requests, waits } = await post([
    answer(500),
    failing(new TypeError('a')),
    answer(200, 'ok'),
  ]);
  assert.equal(error, null);
  assert.equal(requests.length, 3);
  assert.deepEqual(waits, [2000, 4000]);
});

test('a later refusal ends the attempts', async () => {
  const { error, requests } = await post([answer(500), answer(404)]);
  assert.ok(error instanceof WebhookError);
  assert.equal(requests.length, 2);
});

test('Slack can say how long to wait, up to a limit', async () => {
  const cases: readonly (readonly [string, readonly number[]])[] = [
    ['0', [0, 0]],
    ['5', [5000, 5000]],
    ['999', [30_000, 30_000]],
    ['Sun, 10 Jan 2027 06:00:09 GMT', [2000, 4000]],
    ['-1', [2000, 4000]],
    ['1.5', [2000, 4000]],
  ];
  for (const [value, expected] of cases) {
    const { error, waits } = await post([answer(429, '', { 'retry-after': value })]);
    assert.ok(error instanceof SlackPostError);
    assert.equal(error.message, 'Slack answered 429, after 3 attempts.');
    assert.deepEqual(waits, expected, value);
  }
});

test('an error of the network never shows the webhook', async () => {
  const cases: readonly (readonly [unknown, string])[] = [
    [
      new TypeError(`fetch failed for ${WEBHOOK}`, { cause: { code: 'ECONNRESET' } }),
      'the request to Slack failed: TypeError (ECONNRESET), after 3 attempts.',
    ],
    [
      new TypeError('fetch failed', { cause: new Error(WEBHOOK) }),
      'the request to Slack failed: TypeError, after 3 attempts.',
    ],
    [WEBHOOK, 'the request to Slack failed: string, after 3 attempts.'],
    [
      new DOMException('The operation was aborted', 'TimeoutError'),
      'Slack did not answer within 10 s, after 3 attempts.',
    ],
  ];
  for (const [cause, message] of cases) {
    const { error, requests } = await post([failing(cause)]);
    assert.ok(error instanceof SlackPostError);
    assert.equal(error.message, message);
    assert.equal(requests.length, 3);
  }
});

/** A server on this machine that sends every request on, and the paths that it was asked for. */
async function redirecting(testContext: TestContext) {
  const paths: string[] = [];
  const server = createServer((request, response) => {
    paths.push(request.url ?? '');
    response.writeHead(307, { location: '/elsewhere' }).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  testContext.after(() => server.close());
  const { port } = server.address() as AddressInfo;
  return { url: new URL(`http://127.0.0.1:${port}/services/planted`), paths };
}

test('the message does not follow a redirect', async (testContext) => {
  const { url, paths } = await redirecting(testContext);
  await assert.rejects(
    postToSlack(url, PAYLOAD, { fetch, sleep: async () => {} }),
    new SlackPostError('the request to Slack failed: TypeError, after 3 attempts.'),
  );
  assert.deepEqual(paths, ['/services/planted', '/services/planted', '/services/planted']);
});

test('a server that does not answer is given up', async (testContext) => {
  const server = createServer(() => {});
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  testContext.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  await assert.rejects(
    postToSlack(new URL(`http://127.0.0.1:${port}/`), PAYLOAD, {
      fetch,
      sleep: async () => {},
      timeoutMs: 20,
    }),
    new SlackPostError('Slack did not answer within 0.02 s, after 3 attempts.'),
  );
});
