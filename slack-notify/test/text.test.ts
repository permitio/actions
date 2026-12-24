import assert from 'node:assert/strict';
import { test } from 'node:test';

import { codeSpan, escapeMrkdwn, italic, oneLine, plural, urlPart } from '#slack-notify/text';

test('untrusted text cannot link or ping', () => {
  assert.equal(
    escapeMrkdwn('<!channel> <https://example.com|here> <@U0123ABC> a & b'),
    '&lt;!channel&gt; &lt;https://example.com|here&gt; &lt;@U0123ABC&gt; a &amp; b',
  );
  assert.equal(
    escapeMrkdwn('@channel @HERE @everyone'),
    '@\u200Bchannel @\u200BHERE @\u200Beveryone',
  );
  assert.equal(codeSpan('<!here> @here'), '`&lt;!here&gt; @\u200Bhere`');
});

test('untrusted text cannot format itself or close its code span', () => {
  assert.equal(escapeMrkdwn('*a* _b_ ~c~ `d`'), '∗a∗ ＿b＿ ～c～ ’d’');
  assert.equal(codeSpan('typing_extensions'), '`typing_extensions`');
  assert.equal(codeSpan('a`b*c'), '`a’b*c`');
});

test('untrusted text keeps what Slack does not read as formatting', () => {
  for (const same of ['my_file.py', '2.36-9+deb12u1~bpo1', 'a_b_c', 'A_1~2']) {
    assert.equal(escapeMrkdwn(same), same);
  }
  assert.equal(escapeMrkdwn('__init__.py ~> 1.2'), '＿＿init＿＿.py ～&gt; 1.2');
  assert.equal(escapeMrkdwn('_a_b_ (~c~d~) é_é'), '＿a_b＿ (～c~d～) é＿é');
});

test('untrusted text cannot become an emoji with several words', () => {
  assert.equal(escapeMrkdwn(':white_check_mark: ok'), ':white＿check＿mark: ok');
  assert.equal(escapeMrkdwn('a:b:white_check_mark:'), 'a:b:white＿check＿mark:');
  assert.equal(escapeMrkdwn('a_b: my_file.py:12'), 'a_b: my_file.py:12');
});

test('a text with an underscore is not in italics, which Slack would end there', () => {
  assert.equal(italic('Audit: demo.lock'), '_Audit: demo.lock_');
  assert.equal(italic('Audit: my_file.py'), 'Audit: my_file.py');
});

test('text is on one line', () => {
  for (const lineBreak of ['\n', '\r\n', '\t', '\v', '\f', '\u0085', '\u2028', '\u2029']) {
    assert.equal(oneLine(`a${lineBreak}b`), 'a b', JSON.stringify(lineBreak));
  }
  assert.equal(oneLine('  \n a \n '), 'a');
});

test('invisible characters are dropped', () => {
  // A right-to-left override, a zero-width space, a zero-width joiner, a bell and an escape.
  assert.equal(oneLine('a\u202Eb\u200Bc\u200Dd\u0007e\u001B[31mf'), 'abcde[31mf');
  // A zero-width space between the @ and the word does not hide a ping.
  assert.equal(escapeMrkdwn('@\u2060channel'), '@\u200Bchannel');
});

test('a half of a surrogate pair does not stop a message', () => {
  assert.equal(oneLine('a\uD83Db \uD83D\uDE80'), 'a\uFFFDb \u{1F680}');
  assert.equal(urlPart('a/\uDE80'), 'a%2F%EF%BF%BD');
});

test('a value is cut before it is escaped, so no entity or emoji is cut in two', () => {
  assert.equal(escapeMrkdwn('&&&&', 3), '&amp;&amp;&amp;…');
  assert.equal(escapeMrkdwn('🚀🚀🚀', 2), '🚀🚀…');
  assert.equal(escapeMrkdwn('🚀🚀', 2), '🚀🚀');
  assert.equal(codeSpan('abcd', 3), '`abc…`');
  assert.equal(escapeMrkdwn('a'.repeat(100)), 'a'.repeat(100));
  assert.equal(escapeMrkdwn('a'.repeat(101)), `${'a'.repeat(100)}…`);
});

test('a count takes the plural of its noun', () => {
  assert.equal(plural(0, 'finding', 'findings'), '0 findings');
  assert.equal(plural(1, 'finding', 'findings'), '1 finding');
  assert.equal(plural(2, 'finding', 'findings'), '2 findings');
});
