import assert from 'node:assert/strict';
import { test } from 'node:test';

import { section, validatePayload } from '#slack-notify/blocks';
import { InputError } from '#slack-notify/errors';
import { format, formatHeader, formatUrl, withoutBold } from '#slack-notify/format';
import { scopeOf } from '#slack-notify-test/fakes';

const HOSTILE = '<!channel> *a* `b`\n@here [c](https://evil.example) {env.OTHER}';
const HOSTILE_SHOWN = '&lt;!channel&gt; ∗a∗ ’b’ @\u200Bhere [c](https://evil.example) {env.OTHER}';

function shown(template: string, value = ''): string {
  const text = format(scopeOf({ env: { VALUE: value } }), template);
  if (text !== '') {
    validatePayload({
      text,
      blocks: [section(text)],
      unfurl_links: false,
      unfurl_media: false,
    });
  }
  return text;
}

test('a text of the configuration can have bold, code and links', () => {
  assert.equal(
    shown('*Bold*, _italic_, `code` and [the *docs*](https://example.com/a?b=1&c=2).'),
    '*Bold*, _italic_, `code` and <https://example.com/a?b=1&amp;c=2|the *docs*>.',
  );
  assert.equal(shown('a\n• b'), 'a\n• b');
});

test('a text of the configuration cannot ping, and its < > & show as they are', () => {
  assert.equal(shown('a < b & c <!here> @here'), 'a &lt; b &amp; c &lt;!here&gt; @\u200Bhere');
  assert.equal(shown('`<!here> @channel`'), '`&lt;!here&gt; @\u200Bchannel`');
  assert.equal(shown('[@channel](https://example.com)'), '<https://example.com/|@\u200Bchannel>');
});

test('a value shows as it is spelled, wherever it stands', () => {
  assert.equal(shown('By {env.VALUE}!', HOSTILE), `By ${HOSTILE_SHOWN}!`);
  assert.equal(
    shown('[{env.VALUE}](https://example.com)', HOSTILE),
    `<https://example.com/|${HOSTILE_SHOWN}>`,
  );
  assert.equal(shown('`a {env.VALUE}`', '`*b*` <c>\nd'), '`a ’*b*’ &lt;c&gt; d`');
});

test('a text and a value together do not ping', () => {
  assert.equal(shown('Made by @{env.VALUE}', 'here'), 'Made by @\u200Bhere');
  assert.equal(shown('@{env.VALUE}one', 'every'), '@\u200Beveryone');
});

test('the lines of a value become one', () => {
  assert.equal(shown('{env.VALUE}', ' a\n\n  b\tc '), 'a b c');
});

test('a long value is cut', () => {
  const message = `Add a page\n\n${'It has a body. '.repeat(100)}End`;
  assert.ok(shown('{env.VALUE}', message).endsWith('It has a body. End'));
  assert.equal(shown('{env.VALUE}.', 'a'.repeat(2001)), `${'a'.repeat(2000)}….`);
});

test('a value inside a URL is one part of its path', () => {
  assert.equal(
    shown('[a](https://example.com/{env.VALUE}/b)', '../x?y=1#z|<'),
    '<https://example.com/..%2Fx%3Fy%3D1%23z%7C%3C/b|a>',
  );
});

test('a value with a half of a surrogate pair can be a part of a URL', () => {
  assert.equal(
    shown('[page](https://example.com/{env.VALUE})', 'a\uD83D'),
    '<https://example.com/a%EF%BF%BD|page>',
  );
});

test('a value can be a whole URL, and only an https one links', () => {
  assert.equal(shown('[a]({env.VALUE})', 'https://example.com/x'), '<https://example.com/x|a>');
  assert.equal(shown('[a](https://example.com/{env.VALUE})', 'x\n'), '<https://example.com/x|a>');
  assert.equal(shown('[a]({env.VALUE}).', 'http://example.com'), 'a.');
  assert.equal(shown('[a]({env.VALUE}).', 'planted text'), 'a.');
  assert.equal(shown('[a]({env.VALUE}).', ''), 'a.');
});

test('what a blank value leaves empty is left out', () => {
  assert.equal(shown('{env.VALUE}', ' '), '');
  assert.equal(shown('`{env.VALUE}`', ' '), '');
  assert.equal(shown('[{env.VALUE}](https://example.com)', ''), '');
});

test('a blank value between two words leaves one space', () => {
  const link = '[{env.VALUE}](https://example.com)';
  for (const blank of ['{env.VALUE}', '`{env.VALUE}`', link, '{env.VALUE} {env.VALUE}']) {
    assert.equal(shown(`By ${blank} now`, ' '), 'By now', blank);
  }
  assert.equal(shown('By {env.VALUE}{env.VALUE} now, {env.VALUE}', ''), 'By now, ');
  assert.equal(shown('A  b `c  d` {env.VALUE} e', ''), 'A  b `c  d` e');
  assert.equal(formatHeader(scopeOf({ env: { VALUE: '' } }), 'By {env.VALUE} now'), 'By now');
});

test('a line that its values leave blank is left out', () => {
  assert.equal(shown('One\n {env.VALUE}\nTwo', ''), 'One\nTwo');
  assert.equal(shown('One\n{env.VALUE}\nTwo', 'x'), 'One\nx\nTwo');
  assert.equal(shown('One\n\nTwo {env.VALUE}', ''), 'One\n\nTwo ');
});

test('a URL that a workflow must give is an https one', () => {
  const scope = scopeOf({ env: { VALUE: 'http://planted.example' } });
  assert.equal(
    formatUrl(scope, 'https://example.com/{github.ref_name}'),
    'https://example.com/main',
  );
  assert.throws(
    () => formatUrl(scope, '{env.VALUE}'),
    new InputError('"{env.VALUE}" does not give an https URL.'),
  );
});

test('a header is plain text on one line', () => {
  const scope = scopeOf({ env: { VALUE: 'a_b & <c>\nd' } });
  assert.equal(formatHeader(scope, 'Built {env.VALUE}'), 'Built a_b & <c> d');
});

test('a notification shows no asterisks around bold text', () => {
  assert.equal(withoutBold('*a b* and *c*'), 'a b and c');
  assert.equal(
    withoutBold('`*a*` <https://example.com/*a*|*b*>'),
    '`*a*` <https://example.com/*a*|b>',
  );
  assert.equal(withoutBold('2 * 3 * 4, a*'), '2 * 3 * 4, a*');
});
