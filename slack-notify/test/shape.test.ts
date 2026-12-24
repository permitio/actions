import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ShapeError } from '#slack-notify/errors';
import { attempt, Shape } from '#slack-notify/shape';

const config = new Shape(
  {
    name: 'web',
    blank: ' ',
    count: 3,
    zero: 0,
    endless: Number.POSITIVE_INFINITY,
    part: -0.5,
    huge: 2 ** 53,
    on: false,
    none: null,
    list: [{ id: 'a' }, 'b'],
    texts: ['b', 'a', ' '],
  },
  'config',
);

test('a value is read with its type', () => {
  assert.equal(config.at('name').text(), 'web');
  assert.equal(config.at('name').filled(), 'web');
  assert.equal(config.at('blank').text(), ' ');
  assert.equal(config.at('count').count(), 3);
  assert.equal(config.at('zero').count(), 0);
  assert.equal(config.at('part').number(), -0.5);
  assert.equal(config.at('on').flag(), false);
  assert.equal(config.at('name').oneOf(['app', 'web']), 'web');
  assert.equal(config.at('list').items()[0]?.at('id').text(), 'a');
  assert.deepEqual(new Shape(['b', 'a'], 'x').texts(), ['b', 'a']);
});

test('the entries of an object have their places', () => {
  const entries = new Shape({ a: 1, b: 2 }, 'x').entries();
  assert.deepEqual(
    entries.map(([key, { path, value }]) => [key, path, value]),
    [
      ['a', 'x.a', 1],
      ['b', 'x.b', 2],
    ],
  );
});

test('a shape tells objects, lists and texts apart', () => {
  const list = config.at('list');
  const name = config.at('name');
  assert.deepEqual([config.isObject(), list.isObject(), name.isObject()], [true, false, false]);
  assert.deepEqual([config.isList(), list.isList(), name.isList()], [false, true, false]);
  assert.deepEqual([config.isText(), list.isText(), name.isText()], [false, false, true]);
});

test('an absent key and null are the same', () => {
  assert.equal(config.maybe('none'), null);
  assert.equal(config.maybe('other'), null);
  assert.equal(config.maybe('constructor'), null);
  assert.throws(() => config.at('none'), new ShapeError('config has no none'));
});

test('an error names the place and never the value', () => {
  const at = (key: string): Shape => config.at(key);
  const list = config.at('list');
  const cases: readonly (readonly [() => unknown, string])[] = [
    [() => at('name').count(), 'config.name is not a whole number from 0'],
    [() => at('huge').count(), 'config.huge is not a whole number from 0'],
    [() => at('part').count(), 'config.part is not a whole number from 0'],
    [() => at('name').number(), 'config.name is not a number'],
    [() => at('endless').number(), 'config.endless is not a number'],
    [() => at('count').text(), 'config.count is not text'],
    [() => at('blank').filled(), 'config.blank is empty'],
    [() => at('name').flag(), 'config.name is not true or false'],
    [() => at('name').items(), 'config.name is not a list'],
    [() => list.texts(), 'config.list[0] is not text'],
    [() => at('texts').texts(), 'config.texts[2] is empty'],
    [() => at('name').oneOf(['a', 'b']), 'config.name is not one of a, b'],
    [() => list.items()[1]?.at('id'), 'config.list[1] is not an object'],
    [() => list.maybe('id'), 'config.list is not an object'],
    [() => list.entries(), 'config.list is not an object'],
  ];
  for (const [read, message] of cases) {
    assert.throws(read, new ShapeError(message));
  }
});

test('a misspelled key is refused', () => {
  const shape = new Shape({ title: 'a', heading: 'b' }, 'config');
  assert.equal(shape.only(['title', 'heading']), shape);
  assert.throws(() => shape.only(['title']), new ShapeError('config has unknown keys: heading'));
  assert.throws(
    () => new Shape({ ['a'.repeat(50)]: 1 }, 'config').only([]),
    new ShapeError(`config has unknown keys: ${'a'.repeat(40)}`),
  );
});

test('text that is not JSON is refused without repeating it', () => {
  assert.deepEqual(Shape.parse('{"a": 1}', 'config').value, { a: 1 });
  assert.throws(() => Shape.parse('{planted', 'config'), new ShapeError('config is not JSON'));
});

test('an attempt says why a value is not the expected one, and hides no other error', () => {
  assert.deepEqual(
    attempt(() => config.at('count').count()),
    { value: 3 },
  );
  assert.deepEqual(
    attempt(() => config.at('name').count()),
    { why: 'config.name is not a whole number from 0' },
  );
  const defect = new TypeError('a defect');
  assert.throws(
    () =>
      attempt(() => {
        throw defect;
      }),
    defect,
  );
});
