import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  context,
  fields,
  header,
  section,
  truncate,
  TRUNCATED,
  validatePayload,
} from '#slack-notify/blocks';
import { SlackFormatError } from '#slack-notify/errors';
import { linkTo } from '#slack-notify/links';
import { codeSpan, escapeMrkdwn } from '#slack-notify/text';

function payload(blocks: unknown, changes: Readonly<Record<string, unknown>> = {}): unknown {
  return { text: 'A text', blocks, unfurl_links: false, unfurl_media: false, ...changes };
}

/** What a header with this text shows. */
function headerText(text: string): string {
  const block = header(text);
  assert.ok(block.type === 'header');
  return block.text.text;
}

function mrkdwnOf(text: string): unknown {
  return { type: 'mrkdwn', text, verbatim: true };
}

function checkSection(text: string): void {
  validatePayload(payload([section(text)]));
}

test('a header is one line of at most 150 characters', () => {
  assert.equal(headerText('a\nb'), 'a b');
  assert.equal(headerText('a'.repeat(150)), 'a'.repeat(150));
  assert.equal(headerText('a'.repeat(151)), `${'a'.repeat(149)}…`);
  // An emoji counts twice, and its two halves stay together.
  assert.equal(headerText(`a${'🚀'.repeat(75)}`), `a${'🚀'.repeat(74)}…`);
});

test('the check does not cut a header again', () => {
  const block = header('🚀'.repeat(200));
  assert.deepEqual(validatePayload(payload([block])).blocks, [block]);
});

test('a valid message passes unchanged', () => {
  const message = payload([
    header('A title with @here & <tags>'),
    section('*bold* `code` <https://example.com|a link> <https://example.com> &amp; <@U0123ABC>'),
    fields(['one', 'two']),
    context('the end'),
  ]);
  assert.deepEqual(validatePayload(message), message);
});

const SECTIONS_51 = Array.from({ length: 51 }, () => section('a'));
const TEXTS_11 = Array.from({ length: 11 }, () => 'a');
const REFUSED: readonly (readonly [string, unknown, string])[] = [
  ['no object', [], 'the payload is not an object'],
  ['another channel', payload([], { channel: '#a' }), 'the payload has channel, which this poster'],
  ['no text', payload([section('a')], { text: ' ' }), 'text is not text, or is empty'],
  ['a ping in the text', payload([section('a')], { text: '@Here' }), 'text has @channel, @here or'],
  ['a preview', payload([section('a')], { unfurl_links: true }), 'unfurl_links is not false'],
  ['a media preview', payload([section('a')], { unfurl_media: null }), 'unfurl_media is not false'],
  ['no blocks', payload([]), 'blocks is not a list with at least one item'],
  ['no list of blocks', payload('a'), 'blocks is not a list with at least one item'],
  ['51 blocks', payload(SECTIONS_51), 'blocks has 51 items, and Slack takes at most 50'],
  ['a text for a block', payload(['a']), 'blocks[0] is not an object'],
  ['another block', payload([{ type: 'divider' }]), 'blocks[0].type is not header, section or'],
  ['a button', payload([{ ...section('a'), accessory: {} }]), 'blocks[0] has accessory, which'],
  ['no text or fields', payload([{ type: 'section' }]), 'blocks[0] has neither text nor fields'],
  [
    'text and fields',
    payload([{ ...section('a'), ...fields(['a']) }]),
    'blocks[0] has both text and fields',
  ],
  ['11 fields', payload([fields(TEXTS_11)]), 'blocks[0].fields has 11'],
  ['no fields', payload([fields([])]), 'blocks[0].fields is not a list with at least one item'],
  [
    '11 elements',
    payload([{ type: 'context', elements: TEXTS_11.map((text) => mrkdwnOf(text)) }]),
    'blocks[0].elements has 11 items, and Slack takes at most 10',
  ],
  ['a blank field', payload([fields(['a', ' '])]), 'blocks[0].fields[1].text is not text, or is'],
  [
    'plain text in a section',
    payload([{ type: 'section', text: { type: 'plain_text', text: 'a' } }]),
    'blocks[0].text.type is not "mrkdwn"',
  ],
  [
    'text that Slack links itself',
    payload([{ type: 'section', text: { type: 'mrkdwn', text: 'a' } }]),
    'blocks[0].text.verbatim is not true',
  ],
  [
    'mrkdwn in a header',
    payload([{ type: 'header', text: mrkdwnOf('a') }]),
    'blocks[0].text has verbatim, which this poster does not send',
  ],
  [
    'a header of another type',
    payload([{ type: 'header', text: { type: 'mrkdwn', text: 'a', emoji: true } }]),
    'blocks[0].text.type is not "plain_text"',
  ],
  [
    'a header without emoji',
    payload([{ type: 'header', text: { type: 'plain_text', text: 'a' } }]),
    'blocks[0].text.emoji is not true',
  ],
  [
    'a header of two lines',
    payload([{ type: 'header', text: { type: 'plain_text', text: 'a\nb', emoji: true } }]),
    'blocks[0].text.text has a line break',
  ],
  ['a group ping', payload([context('<!here>')]), 'blocks[0].elements[0].text has a <…> that is'],
  ['a group of people', payload([section('<!subteam^S012>')]), 'blocks[0].text.text has a <…>'],
  [
    'a link without https',
    payload([section('<http://a.example>')]),
    'blocks[0].text.text has a <…',
  ],
  ['a channel', payload([section('<#C0123>')]), 'blocks[0].text.text has a <…>'],
  ['an open <', payload([section('a < b')]), 'blocks[0].text.text has a < or > outside a link'],
  ['a bare &', payload([section('a & b')]), 'blocks[0].text.text has an & that is not'],
  ['another entity', payload([section('&nbsp;')]), 'blocks[0].text.text has an & that is not'],
  ['a ping', payload([section('to @Everyone')]), 'blocks[0].text.text has @channel, @here or'],
];

test('the check refuses what Slack would refuse or show wrong, and names the place', () => {
  for (const [name, message, problem] of REFUSED) {
    assert.throws(
      () => validatePayload(message),
      (error: unknown) =>
        error instanceof SlackFormatError &&
        error.message.startsWith(`The Slack message is not valid Block Kit: ${problem}`),
      name,
    );
  }
});

test('an error does not repeat the text, which can be private', () => {
  assert.throws(
    () => validatePayload(payload([section('planted < text')])),
    (error: unknown) => error instanceof Error && !error.message.includes('planted'),
  );
});

test('the check reads a text to its end, also past the limit', () => {
  assert.throws(() => checkSection(`${'a'.repeat(4000)} <!here>`), SlackFormatError);
});

test('a text over the limit of Slack is cut', () => {
  const long = 'word '.repeat(2000);
  const { text, blocks } = validatePayload(
    payload([section(long), fields([long]), context(long)], { text: long }),
  );
  assert.ok(text.length <= 4000 && text.endsWith(TRUNCATED));
  const [first, second, third] = blocks;
  assert.ok(first?.type === 'section' && 'text' in first && first.text.text.length <= 3000);
  assert.ok(first.text.text.length > 2900 && first.text.text.endsWith(TRUNCATED));
  assert.ok(second?.type === 'section' && 'fields' in second);
  assert.ok((second.fields[0]?.text.length ?? 0) <= 2000);
  assert.ok(third?.type === 'context' && (third.elements[0]?.text.length ?? 0) <= 3000);
});

test('a cut keeps the people whom the text pings', () => {
  const people = ' <@U0123ABC> <@W0456DEF>';
  const got = truncate(`${'word '.repeat(700)}${people}`, 3000);
  assert.ok(got.length <= 3000 && got.length > 2900);
  assert.ok(got.endsWith(`${TRUNCATED}${people}`));
  assert.doesNotThrow(() => checkSection(got));
  assert.ok(truncate(people.repeat(3), 40).length <= 40);
});

test('a cut leaves nothing open', () => {
  const cases: readonly (readonly [string, string, number, string])[] = [
    ['short', 'a text', 6, 'a text'],
    ['a link', 'see <https://example.com|the page>', 33, `see${TRUNCATED}`],
    ['an entity', `${'a'.repeat(10)}&amp;${'b'.repeat(20)}`, 26, `${'a'.repeat(10)}${TRUNCATED}`],
    ['a code span', `ab \`${'c'.repeat(30)}\``, 30, `ab${TRUNCATED}`],
    ['bold text', `ab *${'c'.repeat(30)}*`, 30, `ab${TRUNCATED}`],
    ['code in bold text', `ab *c \`d\` ${'e'.repeat(30)}*`, 30, `ab${TRUNCATED}`],
    ['an asterisk in code', `\`*\` ${'c'.repeat(30)}`, 20, `\`*\` cc${TRUNCATED}`],
    ['half an emoji', `ab🚀${'c'.repeat(30)}`, 17, `ab${TRUNCATED}`],
    ['a line', `${'a'.repeat(10)}\n${'b'.repeat(30)}`, 30, `${'a'.repeat(10)}\n${TRUNCATED}`],
    ['an early line', `a\n${'b'.repeat(40)}`, 30, `a\n${'b'.repeat(14)}${TRUNCATED}`],
    ['a backtick in a label', `<https://a.example|\`> ${'b'.repeat(30)}`, 40, ''],
  ];
  for (const [name, text, max, cut] of cases) {
    const got = truncate(text, max);
    assert.ok(got.length <= max, name);
    if (cut !== '') {
      assert.equal(got, cut, name);
    }
    assert.doesNotThrow(() => checkSection(got), name);
  }
});

test('hostile text stays valid when it is cut at any length', () => {
  const hostile = '<!channel> `x` *y* & @here 🚀 <https://evil.example|a>\n';
  const text = [
    escapeMrkdwn(hostile),
    codeSpan(hostile),
    `*${linkTo('https://example.com/?a=1&b=2', codeSpan(hostile))}*`,
    linkTo('https://example.com', `*${escapeMrkdwn(hostile)}*`),
  ].join(' ');
  for (let max = 20; max < text.length; max += 1) {
    const cut = truncate(text, max);
    assert.ok(cut.length <= max);
    assert.doesNotThrow(() => checkSection(cut), `cut at ${max}`);
    // A backtick in the address of a link does not count.
    const code = [...cut.matchAll(/<[^|>]*|`/gu)].filter(([found]) => found === '`').length;
    assert.equal(code % 2, 0, `an open code span at ${max}`);
  }
});
