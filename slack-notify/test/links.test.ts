import assert from 'node:assert/strict';
import { test } from 'node:test';

import { link, linkTo } from '#slack-notify/links';

test('a link shows its label', () => {
  assert.equal(linkTo('https://example.com/a', '*a*'), '<https://example.com/a|*a*>');
  assert.equal(link('https://example.com/a', 'abcdef', 3), '<https://example.com/a|abc…>');
});

test('the label cannot end the link or split it', () => {
  assert.equal(link('https://example.com/a', 'a|<b>'), '<https://example.com/a|a\u2502&lt;b&gt;>');
  assert.equal(linkTo('https://example.com/a', '`a|b`'), '<https://example.com/a|`a\u2502b`>');
});

test('the URL cannot end the link or ping', () => {
  assert.equal(
    linkTo('https://example.com/a|b>c<d?x=1&y=@channel', 'a'),
    '<https://example.com/a%7Cb%3Ec%3Cd?x=1&amp;y=%40channel|a>',
  );
  assert.equal(linkTo('https://example.com/a b\n', 'a'), '<https://example.com/a%20b|a>');
  // In the Markdown of a job summary a backslash would escape the end of the URL.
  assert.equal(linkTo('https://example.com/?a\\', 'a'), '<https://example.com/?a%5C|a>');
});

test('without a safe URL the label stands alone', () => {
  for (const url of [
    '',
    'example.com',
    'http://example.com',
    'ftp://example.com',
    'https://user@example.com',
    'https://:pass@example.com',
    `https://example.com/${'a'.repeat(500)}`,
  ]) {
    assert.equal(linkTo(url, 'a label'), 'a label', url);
  }
});

test('a link without a label is nothing', () => {
  assert.equal(linkTo('https://example.com', ''), '');
  assert.equal(linkTo('https://example.com', ' '), ' ');
});
