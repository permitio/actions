import assert from 'node:assert/strict';
import { test } from 'node:test';

import { type SlackPayload, validatePayload } from '#slack-notify/blocks';
import { InputError, ShapeError } from '#slack-notify/errors';
import { compose, type Level } from '#slack-notify/message';
import { notice } from '#slack-notify/messages/notice';
import { Shape } from '#slack-notify/shape';
import { type Given, messageContext, SHA, shownText } from '#slack-notify-test/fakes';

const FOOTER =
  `Branch \`main\` · Commit <https://github.com/octo/example/commit/${SHA}|0123456>` +
  ' · <https://github.com/octo/example/actions/runs/42|View the run>';

interface Built {
  readonly level: Level;
  readonly complete: boolean;
  readonly payload: SlackPayload;
  /** What the message shows above the footer. */
  readonly shown: string;
}

function build(config: unknown, given: Given = {}): Built {
  const message = notice(new Shape(config, 'config'), messageContext(given));
  assert.ok(message.kind === 'post');
  const { level, complete, content } = message;
  const payload = validatePayload(compose(content));
  const lines = shownText(payload).split('\n');
  const footer = lines.pop() ?? '';
  assert.match(footer, /^(?:Branch|Tag) .* · Commit .*\|View the run>$/u);
  return { level, complete, payload, shown: lines.join('\n') };
}

test('a text alone is one line with an emoji', () => {
  const { level, complete, payload, shown } = build({
    text: '*{github.repository}*: the build is done.',
  });
  assert.deepEqual([level, complete], ['notice', true]);
  assert.equal(shown, ':information_source: *octo/example*: the build is done.');
  assert.equal(payload.text, ':information_source: octo/example: the build is done.');
  assert.equal(shownText(payload), `${shown}\n${FOOTER}`);
});

test('a title is a header and what the notification shows', () => {
  const { payload, shown } = build(
    {
      level: 'alert',
      title: 'CI of {env.NAME} failed',
      text: 'Read the log.',
    },
    { env: { NAME: 'a_b <c>' } },
  );
  assert.equal(payload.blocks[0]?.type, 'header');
  assert.equal(shown, ':rotating_light: CI of a_b <c> failed\nRead the log.');
  assert.equal(payload.text, ':rotating_light: CI of a_b &lt;c&gt; failed');
});

test('a title that its values leave blank is no header', () => {
  const { payload, shown } = build({ title: '{env.TITLE}', text: 'Read the log.' });
  assert.equal(payload.blocks[0]?.type, 'section');
  assert.equal(shown, ':information_source: Read the log.');
});

test('a message needs a text', () => {
  assert.throws(() => build({ title: 'a' }), new ShapeError('config has no text'));
  for (const text of ['', ' ', '{env.EMPTY}']) {
    assert.throws(
      () => build({ text }),
      new ShapeError('config.text is empty once its values are filled in'),
    );
  }
});

test('an option of another name is refused', () => {
  assert.throws(
    () => build({ text: 'a', message: 'b' }),
    new ShapeError('config has unknown keys: message'),
  );
});

test('the level follows the result of a job, and brings its emoji', () => {
  const config = { level: '{needs.deploy.result}', text: 'The deployment {needs.deploy.ended}.' };
  const cases: readonly (readonly [string, Level, string])[] = [
    ['success', 'ok', ':white_check_mark: The deployment passed.'],
    ['failure', 'alert', ':rotating_light: The deployment failed.'],
    ['cancelled', 'alert', ':rotating_light: The deployment was cancelled.'],
    ['skipped', 'alert', ':rotating_light: The deployment did not run.'],
  ];
  for (const [result, level, shown] of cases) {
    const built = build(config, { needs: { deploy: { result } } });
    assert.deepEqual([built.level, built.shown], [level, shown]);
  }
});

test('a workflow can choose the emoji, or leave it to the level', () => {
  const config = { level: 'ok', emoji: '{env.EMOJI}', text: 'Deployed.' };
  assert.equal(build(config, { env: { EMOJI: ':rocket:' } }).shown, ':rocket: Deployed.');
  assert.equal(build(config).shown, ':white_check_mark: Deployed.');
  assert.throws(() => build({ ...config, emoji: 'rocket' }), InputError);
});

test('only an alert pings the people that the workflow names', () => {
  const config = { level: '{needs.test.result}', text: 'The tests ended.', mentions: 'U0123ABC' };
  const failed = build(config, { needs: { test: { result: 'failure' } } });
  assert.equal(failed.shown, ':rotating_light: The tests ended. <@U0123ABC>');
  assert.ok(!failed.payload.text.includes('U0123ABC'));
  const passed = build(config, { needs: { test: { result: 'success' } } });
  assert.equal(passed.shown, ':white_check_mark: The tests ended.');
});

test('a deployment shows what, where and who, with the blank facts left out', () => {
  const config = {
    level: 'ok',
    emoji: ':rocket:',
    title: 'web is deployed to {github.event.inputs.environment}',
    text: 'Release [{env.TAG}]({run.repository-url}/releases/tag/{env.TAG}) by {env.WHO}.',
    fields: [
      { title: 'Image', text: '`{needs.build.outputs.image}`' },
      { title: 'Reason', text: '{github.event.inputs.reason}' },
      { title: 'Change', text: '{github.event.head_commit.message}' },
    ],
    closing: 'Look at the [dashboard](https://status.example.com) for an hour.',
  };
  const { shown } = build(config, {
    needs: { build: { result: 'success', outputs: { image: 'demo/web:1.2.3' } } },
    event: {
      inputs: { environment: 'staging', reason: '' },
      head_commit: { message: 'Fix *it*\n\nMore' },
    },
    env: { TAG: 'v1.2.3+a', WHO: 'octocat' },
  });
  assert.equal(
    shown,
    [
      ':rocket: web is deployed to staging',
      'Release <https://github.com/octo/example/releases/tag/v1.2.3%2Ba|v1.2.3+a> by octocat.',
      '*Image*\n`demo/web:1.2.3`',
      '*Change*\nFix ∗it∗ More',
      'Look at the <https://status.example.com/|dashboard> for an hour.',
    ].join('\n'),
  );
});

test('a report of a script shows its lists, and how much they leave out', () => {
  const { shown, payload } = build({
    title: 'Slow tests',
    text: '3 tests take more than a minute.',
    lists: [
      { title: 'Slowest', items: ['`a.test.ts`: 90 s', '`b.test.ts`: 80 s', 'c'], max: 2 },
      { title: 'New', items: [] },
    ],
  });
  assert.equal(
    shown,
    [
      ':information_source: Slow tests',
      '3 tests take more than a minute.',
      '*Slowest*\n• `a.test.ts`: 90 s\n• `b.test.ts`: 80 s\n…and 1 more.',
    ].join('\n'),
  );
  assert.equal(payload.text, ':information_source: Slow tests');
});

test('the footer can be about another branch and commit than the run', () => {
  const sha = 'fedcba9876543210fedcba9876543210fedcba98';
  const { payload } = build(
    { text: 'a', branch: 'release/1', commit: '{env.SHA}' },
    { env: { SHA: sha } },
  );
  assert.ok(
    shownText(payload).includes(
      `Branch \`release/1\` · Commit <https://github.com/octo/example/commit/${sha}|fedcba9>`,
    ),
  );
});

test('hostile values are shown as they are spelled, in every option', () => {
  const template = '{env.VALUE}';
  const { payload, shown } = build(
    {
      title: template,
      text: template,
      branch: template,
      fields: [{ title: template, text: template }],
      lists: [{ title: template, items: [template] }],
      closing: template,
    },
    { env: { VALUE: '<!channel> @here *a* `b` <https://evil.example|c> & {run.url}' } },
  );
  const inert =
    '&lt;!channel&gt; @\u200Bhere ∗a∗ ’b’ &lt;https://evil.example|c&gt; &amp; {run.url}';
  assert.equal(payload.text, `:information_source: ${inert}`);
  assert.equal(
    shown,
    [
      ':information_source: <!channel> @here *a* `b` <https://evil.example|c> & {run.url}',
      inert,
      `*${inert}*\n${inert}`,
      `*${inert}*\n• ${inert}`,
      inert,
    ].join('\n'),
  );
});

test('texts over the limits of Slack are cut, and the message stays valid', () => {
  const long = '`word` & [a *link*](https://example.com/a?b=1&c=2) '.repeat(200);
  const { payload } = build({
    title: long,
    text: long,
    fields: Array.from({ length: 25 }, () => ({ title: 'A field', text: long })),
    lists: [
      { title: 'A list', items: Array.from({ length: 40 }, () => long.slice(0, 500)), max: 30 },
    ],
    closing: long,
  });
  assert.ok(payload.blocks.length <= 50);
  assert.match(shownText(payload), /…and 10 more\./u);
});
