import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { toMarkdown } from '#slack-notify/markdown';
import { codeSpan, escapeMrkdwn } from '#slack-notify/text';

describe('toMarkdown', () => {
  it('keeps the formatting of a message', () => {
    const cases: readonly (readonly [string, string])[] = [
      [':x: *Demo*: 2 high', String.raw`:x: **Demo**\: 2 high`],
      ['`a_b` 1.0.0', '`a_b` 1.0.0'],
      ['`&lt;T&gt; &amp; U`', '`<T> & U`'],
      ['&lt;T&gt; &amp; U', String.raw`\<T\> \& U`],
      ['_Demo; Other_', '_Demo; Other_'],
      ['<https://example.com/a?b=1&amp;c|CVE-1>', '[CVE-1](<https://example.com/a?b=1&c>)'],
      ['*<https://example.com/1|The run> failed*', '**[The run](<https://example.com/1>) failed**'],
      ['line\nline', 'line\nline'],
    ];
    for (const [mrkdwn, markdown] of cases) {
      assert.equal(toMarkdown(mrkdwn), markdown);
    }
  });

  it('does not ping anybody', () => {
    assert.equal(toMarkdown('Octo <@U0123ABCD>'), 'Octo ');
  });

  it('shows untrusted text as it is spelled', () => {
    const hostile =
      '<img src=x> [a](https://evil.example) https://evil.example www.evil.example ' +
      '@octocat #1 ![x](y) <!-- | --> \\';
    const markdown = toMarkdown(escapeMrkdwn(hostile, 500));
    assert.doesNotMatch(markdown, /(?<!\\)[<>[\]@#!|]/u);
    assert.doesNotMatch(markdown, /https:|www\./u);
    assert.ok(markdown.endsWith(String.raw`\\`));
  });

  it('keeps a code span closed', () => {
    assert.equal(toMarkdown(codeSpan('a`b <c>')), '`a’b <c>`');
  });
});
