import assert from 'node:assert/strict';
import { test } from 'node:test';

import { context } from '#slack-notify/blocks';
import {
  optional,
  optionalText,
  readEmoji,
  readFields,
  readFooter,
  readLevel,
  readLists,
  readMentions,
  readPlace,
} from '#slack-notify/common';
import { InputError, ShapeError } from '#slack-notify/errors';
import { footer } from '#slack-notify/run';
import { Shape } from '#slack-notify/shape';
import { RUN, scopeOf } from '#slack-notify-test/fakes';

const OTHER_SHA = 'fedcba9876543210fedcba9876543210fedcba98';

const scope = scopeOf({
  needs: { test: { result: 'failure' }, build: { result: 'success' } },
  env: { BLANK: ' ', VALUE: 'a_b', SHA: OTHER_SHA, IDS: 'U0123ABC\nW0456DEF' },
});

function config(value: unknown): Shape {
  return new Shape(value, 'config');
}

test('an option is absent when its values leave it blank', () => {
  const given = config({ filled: '{env.VALUE}', blank: '{env.BLANK}', none: null });
  assert.equal(optional(scope, given, 'filled'), 'a_b');
  assert.equal(optionalText(scope, given, 'filled'), 'a_b');
  for (const key of ['blank', 'none', 'other']) {
    assert.equal(optional(scope, given, key), null);
    assert.equal(optionalText(scope, given, key), null);
  }
  assert.throws(
    () => optional(scope, config({ a: 1 }), 'a'),
    new ShapeError('config.a is not text'),
  );
});

test('the footer is about the run, unless the message is about another ref', () => {
  assert.deepEqual(readFooter(scope, config({})), footer(RUN));
  assert.deepEqual(
    readFooter(scope, config({ branch: '{env.BLANK}', commit: '{env.BLANK}' })),
    footer(RUN),
  );
  assert.deepEqual(
    readFooter(
      scopeOf({ env: { SHA: OTHER_SHA } }),
      config({ branch: 'next', commit: '{env.SHA}' }),
    ),
    footer({
      ...RUN,
      ref: 'next',
      sha: OTHER_SHA,
      commitUrl: `https://github.com/octo/example/commit/${OTHER_SHA}`,
    }),
  );
});

test('the footer of a tag can name a branch', () => {
  const tag = { ...scope, run: { ...RUN, ref: 'v1.2.3', refType: 'tag' as const } };
  assert.deepEqual(readFooter(tag, config({ branch: 'main' })), footer(RUN));
});

test('a commit that is not a full ID is refused', () => {
  for (const commit of ['0123456', 'main', `${OTHER_SHA}/../x`]) {
    assert.throws(
      () => readFooter(scope, config({ commit })),
      new InputError('config.commit is not the full ID of a commit.'),
    );
  }
});

const RUN_LINK = '<https://github.com/octo/example/actions/runs/42|View the run>';
const APP_COMMIT = `Commit <https://github.com/octo/app/commit/${OTHER_SHA}|fedcba9>`;

/** The last line of a message about a branch of octo/app. */
function appFooter(branch: string): string {
  const options = { repository: 'octo/app', branch, commit: OTHER_SHA };
  return JSON.stringify(readFooter(scope, config(options)));
}

test('the footer can be about another repository, and still links the run', () => {
  const other = { repository: 'octo/{env.NAME}', branch: '{env.BRANCH}', commit: '{env.SHA}' };
  const values = { NAME: 'app', BRANCH: 'release/1', SHA: OTHER_SHA };
  const branch = 'Branch <https://github.com/octo/app/tree/release%2F1|`release/1`>';
  assert.deepEqual(
    readFooter(scopeOf({ env: values }), config(other)),
    context(`${branch} · ${APP_COMMIT} · ${RUN_LINK}`),
  );
  const server = scopeOf({ env: { ...values, GITHUB_SERVER_URL: 'https://github.example/' } });
  const text = JSON.stringify(readFooter(server, config(other)));
  assert.ok(text.includes('<https://github.example/octo/app/tree/release%2F1|'), text);
  assert.ok(text.includes(`<https://github.example/octo/app/commit/${OTHER_SHA}|`), text);
  assert.ok(text.includes('<https://github.example/octo/example/actions/runs/42|'), text);
});

test('the branch or the tag of the run is not one of another repository', () => {
  const other = config({ repository: 'octo/app', branch: '{env.BLANK}', commit: OTHER_SHA });
  const tag = { ...scope, run: { ...RUN, ref: 'v1.2.3', refType: 'tag' as const } };
  for (const given of [scope, tag]) {
    assert.deepEqual(readFooter(given, other), context(`${APP_COMMIT} · ${RUN_LINK}`));
    assert.deepEqual(readPlace(given, other), { text: 'octo/app', mrkdwn: 'octo/app' });
  }
});

test('a blank repository is that of the run', () => {
  const blank = { repository: '{env.BLANK}', branch: 'next', commit: OTHER_SHA };
  const { repository: _, ...without } = blank;
  assert.deepEqual(readFooter(scope, config(blank)), readFooter(scope, config(without)));
  assert.deepEqual(readFooter(scope, config({ repository: '{env.BLANK}' })), footer(RUN));
  assert.deepEqual(readPlace(scope, config(blank)), readPlace(scope, config(without)));
});

test('a repository that is not owner/name is refused', () => {
  for (const repository of [
    'app',
    'octo/',
    '/app',
    'octo/app/tree',
    'https://github.com/octo/app',
    'octo/..',
    'octo/.',
    '../app',
    'octo/a b',
    'octo/app\nx',
    'octo/a|b',
    'octo/<!channel>',
    `octo/${'a'.repeat(101)}`,
  ]) {
    const other = config({ repository, commit: OTHER_SHA });
    const error = new InputError('config.repository is not in the form owner/name.');
    assert.throws(() => readFooter(scope, other), error, repository);
    assert.throws(() => readPlace(scope, other), error, repository);
  }
  for (const repository of ['octo/app', 'octo-1/my_app.js', 'octo_corp/.github', 'o/..a']) {
    assert.equal(readPlace(scope, config({ repository, commit: OTHER_SHA })).text, repository);
  }
});

test('a repository needs the commit, because that of the run is not in it', () => {
  for (const commit of [undefined, '', '{env.BLANK}']) {
    assert.throws(
      () => readFooter(scope, config({ repository: 'octo/app', branch: 'main', commit })),
      new InputError('config.repository needs the commit option too.'),
    );
  }
});

test('a branch of another repository can neither ping nor lead somewhere else', () => {
  const hostile = appFooter('../../../x/y?a=<!channel>|@here`');
  const url =
    'https://github.com/octo/app/tree/..%2F..%2F..%2Fx%2Fy%3Fa%3D%3C!channel%3E%7C%40here%60';
  const label = '../../../x/y?a=&lt;!channel&gt;\u2502@\u200Bhere’';
  assert.ok(hostile.includes(`Branch <${url}|\`${label}\`> · Commit`), hostile);
  const long = appFooter('a'.repeat(600));
  assert.ok(long.includes(`Branch \`${'a'.repeat(100)}…\` · Commit`), long);
});

test('the place is the repository that the message is about, with its branch', () => {
  assert.equal(readPlace(scope, config({})).text, 'octo/example (main)');
  assert.equal(readPlace(scope, config({ branch: 'next' })).text, 'octo/example (next)');
  const other = config({ repository: 'octo/my_app_', branch: 'a_b_', commit: OTHER_SHA });
  assert.deepEqual(readPlace(scope, other), {
    text: 'octo/my_app_ (a_b_)',
    mrkdwn: 'octo/my_app\uFF3F (a_b\uFF3F)',
  });
});

test('only an alert pings people', () => {
  const people = config({ mentions: 'U0123ABC, U0456DEF' });
  assert.equal(readMentions(scope, people, 'alert'), ' <@U0123ABC> <@U0456DEF>');
  assert.equal(readMentions(scope, people, 'notice'), '');
  assert.equal(readMentions(scope, people, 'ok'), '');
  assert.equal(readMentions(scope, config({}), 'alert'), '');
  assert.equal(
    readMentions(scope, config({ mentions: '{env.IDS}' }), 'alert'),
    ' <@U0123ABC> <@W0456DEF>',
  );
});

test('a mention that is not a person is refused at every level', () => {
  for (const mentions of ['!channel', 'S0123ABC', 'here', '<@U0123ABC>', 'U0123ABC !here']) {
    assert.throws(
      () => readMentions(scope, config({ mentions }), 'ok'),
      new InputError('config.mentions has something that is not the ID of a Slack user.'),
      mentions,
    );
  }
});

test('an emoji is one emoji', () => {
  assert.equal(readEmoji(scope, config({ emoji: ':rocket:' })), ':rocket:');
  assert.equal(readEmoji(scope, config({ emoji: ':+1:' })), ':+1:');
  assert.equal(readEmoji(scope, config({ emoji: '{env.BLANK}' })), null);
  for (const emoji of ['rocket', ':a b:', ':a: <!here>', '🚀']) {
    assert.throws(
      () => readEmoji(scope, config({ emoji })),
      new InputError('config.emoji is not an emoji such as :rocket:.'),
    );
  }
});

test('a level is one of three, or follows from the result of a job', () => {
  const cases: readonly (readonly [string, string])[] = [
    ['alert', 'alert'],
    ['notice', 'notice'],
    ['ok', 'ok'],
    ['success', 'ok'],
    ['failure', 'alert'],
    ['cancelled', 'alert'],
    ['skipped', 'alert'],
    ['{needs.test.result}', 'alert'],
    ['{needs.build.result}', 'ok'],
    ['{env.BLANK}', 'alert'],
    ['', 'alert'],
  ];
  for (const [level, expected] of cases) {
    assert.equal(readLevel(scope, config({ level })), expected, level);
  }
  assert.equal(readLevel(scope, config({})), 'notice');
  assert.throws(
    () => readLevel(scope, config({ level: 'warning' })),
    new InputError('config.level is neither one of alert, notice, ok nor the result of a job.'),
  );
});

test('a field with nothing to say is left out', () => {
  assert.deepEqual(readFields(scope, config({})), []);
  assert.deepEqual(
    readFields(
      scope,
      config({
        fields: [
          { title: 'Value', text: '`{env.VALUE}`' },
          { title: 'Reason', text: ' {env.BLANK} ' },
          { title: ' {env.BLANK} ', text: 'No title' },
        ],
      }),
    ),
    [
      { title: 'Value', lines: ['`a_b`'] },
      { title: '', lines: ['No title'] },
    ],
  );
});

test('a field needs its title and its text, and nothing else', () => {
  const cases: readonly (readonly [unknown, string])[] = [
    [{ text: 'a' }, 'config.fields[0] has no title'],
    [{ title: ' ', text: 'a' }, 'config.fields[0].title is empty'],
    [{ title: 'a' }, 'config.fields[0] has no text'],
    [{ title: 'a', text: 'b', short: true }, 'config.fields[0] has unknown keys: short'],
  ];
  for (const [field, message] of cases) {
    assert.throws(() => readFields(scope, config({ fields: [field] })), new ShapeError(message));
  }
  assert.throws(
    () => readFields(scope, config({ fields: {} })),
    new ShapeError('config.fields is not a list'),
  );
});

test('a list shows its items as bullets', () => {
  assert.deepEqual(
    readLists(
      scope,
      config({
        lists: [
          { title: 'Slowest {env.VALUE}', items: ['one', ' {env.BLANK} ', '`two`'], max: 1 },
          { title: 'Empty', items: ['{env.BLANK}'] },
          { title: 'None', items: [] },
          { title: ' {env.BLANK} ', items: ['three'] },
        ],
      }),
    ),
    [
      { title: '*Slowest a_b*', lines: ['• one', '• `two`'], max: 1 },
      { title: '', lines: ['• three'], max: 10 },
    ],
  );
});

test('a list needs its title and items', () => {
  const cases: readonly (readonly [unknown, string])[] = [
    [{ items: ['a'] }, 'config.lists[0] has no title'],
    [{ title: 'a' }, 'config.lists[0] has no items'],
    [{ title: 'a', items: 'b' }, 'config.lists[0].items is not a list'],
    [{ title: 'a', items: [1] }, 'config.lists[0].items[0] is not text'],
    [{ title: 'a', items: ['b'], max: '5' }, 'config.lists[0].max is not a whole number from 0'],
    [{ title: 'a', items: ['b'], limit: 5 }, 'config.lists[0] has unknown keys: limit'],
  ];
  for (const [list, message] of cases) {
    assert.throws(() => readLists(scope, config({ lists: [list] })), new ShapeError(message));
  }
});
