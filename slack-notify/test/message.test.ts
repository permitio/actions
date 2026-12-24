import assert from 'node:assert/strict';
import { test } from 'node:test';

import { context, header, section, validatePayload } from '#slack-notify/blocks';
import { compose, type Content } from '#slack-notify/message';
import { shownText } from '#slack-notify-test/fakes';

const CONTENT: Content = {
  header: null,
  text: 'What a notification shows',
  opening: ['The opening'],
  footer: context('The footer'),
};

function lines(count: number, line = 'a line'): readonly string[] {
  return Array.from({ length: count }, (_value, index) => `${line} ${index}`);
}

test('a message has its texts in one order', () => {
  const payload = compose({
    ...CONTENT,
    header: 'The header',
    groups: [
      { title: '', fields: [{ title: 'One', lines: ['1', '2'] }] },
      { title: 'A group', fields: [{ title: 'Two', lines: ['3'] }] },
    ],
    lists: [{ title: '*A list*', lines: ['• a', '• b'], max: 10 }],
    closing: ['The closing'],
  });
  assert.equal(payload.text, 'What a notification shows');
  assert.equal(
    shownText(payload),
    [
      'The header',
      'The opening',
      '*One*\n1\n2',
      '*A group*',
      '*Two*\n3',
      '*A list*\n• a\n• b',
      'The closing',
      'The footer',
    ].join('\n'),
  );
  assert.deepEqual(validatePayload(payload), payload);
});

test('a message without a header is its opening and its footer', () => {
  assert.deepEqual(compose(CONTENT).blocks, [section('The opening'), CONTENT.footer]);
  assert.deepEqual(compose({ ...CONTENT, header: 'a' }).blocks[0], header('a'));
});

test('a field without a title is only its lines', () => {
  const payload = compose({
    ...CONTENT,
    groups: [{ title: '', fields: [{ title: '', lines: ['alone'] }] }],
  });
  assert.equal(shownText(payload), 'The opening\nalone\nThe footer');
});

test('more than ten fields take several blocks', () => {
  const fields = lines(21).map((title) => ({ title, lines: ['a'] }));
  const { blocks } = validatePayload(compose({ ...CONTENT, groups: [{ title: '', fields }] }));
  assert.deepEqual(
    blocks.map((block) => ('fields' in block ? block.fields.length : 0)),
    [0, 10, 10, 1, 0],
  );
});

test('a list says how many of its lines it leaves out', () => {
  const payload = compose({ ...CONTENT, lists: [{ title: 'Files', lines: lines(5), max: 2 }] });
  assert.equal(
    shownText(payload),
    'The opening\nFiles\na line 0\na line 1\n…and 3 more.\nThe footer',
  );
});

test('a message with too many blocks says that it leaves some out', () => {
  const group = { title: '', fields: [{ title: '', lines: ['a field'] }] };
  const list = { title: 'Files', lines: lines(60, 'a'.repeat(2000)), max: 100 };
  const content = { ...CONTENT, header: 'The header', groups: [group], closing: ['The closing'] };
  const { blocks } = validatePayload(compose({ ...content, lists: [list] }));
  assert.equal(blocks.length, 50);
  const shown = shownText(compose({ ...content, lists: [list] })).split('\n');
  assert.deepEqual(shown.slice(0, 5), [
    'The header',
    'The opening',
    'a field',
    'Files',
    list.lines[0],
  ]);
  assert.deepEqual(shown.slice(-4), [
    list.lines[43],
    '_The rest is left out, because the message is too long for Slack._',
    'The closing',
    'The footer',
  ]);
});

test('a message can be composed with fewer characters', () => {
  const list = { title: '', lines: lines(10, 'a'.repeat(2000)), max: 100 };
  const content = { ...CONTENT, lists: [list] };
  const { blocks } = validatePayload(compose(content, 10_000));
  assert.ok(JSON.stringify(blocks).length <= 10_000);
  assert.equal(blocks.length, 7);
  assert.deepEqual(blocks.at(-1), CONTENT.footer);
  assert.deepEqual(compose(CONTENT, 10_000), compose(CONTENT));
});

test('a long list takes several blocks and loses no line', () => {
  const list = { title: 'Files', lines: lines(100, 'a'.repeat(80)), max: 100 };
  const payload = validatePayload(compose({ ...CONTENT, lists: [list] }));
  assert.equal(payload.blocks.length, 5);
  assert.equal(
    shownText(payload),
    ['The opening', 'Files', ...list.lines, 'The footer'].join('\n'),
  );
});
