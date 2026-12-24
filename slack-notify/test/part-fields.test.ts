import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { messageContext } from '#slack-notify-test/fakes';
import type { PartResult, PartType } from '#slack-notify/part';
import { fieldGroups, readParts, type ShownPart } from '#slack-notify/part-fields';
import { isComplete } from '#slack-notify/scan/gaps';
import { Shape } from '#slack-notify/shape';

const CLEAN: PartResult = {
  produced: true,
  phrases: [],
  lines: [':white_check_mark: Fine.'],
  findings: [],
  lists: [],
};

function gives(result: Partial<PartResult>, keys: readonly string[] = []): PartType {
  return { keys, evaluate: () => ({ ...CLEAN, ...result }) };
}

const TYPES: Readonly<Record<string, PartType>> = {
  clean: gives({}, ['own']),
  found: gives({ phrases: [{ level: 'alert', text: '2 leaks' }] }),
  failed: gives({
    produced: false,
    phrases: [{ level: 'alert', text: 'the scan job failed', failed: true }],
  }),
};

function read(parts: unknown, needs: unknown = {}): readonly ShownPart[] {
  return readParts(new Shape(parts, 'config.parts'), TYPES, messageContext({ needs }));
}

describe('readParts', () => {
  it('refuses what it does not know', () => {
    const refused: readonly (readonly [unknown, string])[] = [
      [[], 'config.parts has no part'],
      [[{ title: 'A' }], 'config.parts[0] has no type'],
      [[{ type: 'other', title: 'A' }], 'config.parts[0].type is not one of clean, found, failed'],
      [[{ type: 'clean' }], 'config.parts[0] has no title'],
      [[{ type: 'found', title: 'A', own: 1 }], 'config.parts[0] has unknown keys: own'],
      ...['true', 'false'].map(
        (skip) =>
          [
            [{ type: 'clean', title: 'A', skip }],
            'config.parts[0].skip is a flag, and not the reason of a skip',
          ] as const,
      ),
    ];
    for (const [parts, message] of refused) {
      assert.throws(() => read(parts), { name: 'ShapeError', message });
    }
  });

  it('takes the options of the type', () => {
    assert.equal(read([{ type: 'clean', title: 'A', own: 1 }]).length, 1);
  });

  it('shows a part that was skipped, with the reason, and does not evaluate it', () => {
    const needs = { alerts: { result: 'success', outputs: { why: 'no <token>' } } };
    const [part] = read(
      [{ type: 'failed', title: 'Alerts', skip: '{needs.alerts.outputs.why}' }],
      needs,
    );
    assert.equal(part?.skipped, true);
    assert.deepEqual(part.result.lines, [':fast_forward: Skipped: no &lt;token&gt;']);
    assert.equal(part.result.produced, null);
    assert.equal(isComplete([part]), true);
  });

  it('evaluates a part when the value of skip is empty', () => {
    const needs = { alerts: { result: 'success', outputs: {} } };
    const [part] = read(
      [{ type: 'failed', title: 'Alerts', skip: '{needs.alerts.outputs.why}' }],
      needs,
    );
    assert.equal(part?.skipped, false);
    assert.equal(part.result.produced, false);
  });
});

describe('fieldGroups', () => {
  it('puts parts of one group together, where the first of them is', () => {
    const groups = fieldGroups(
      read([
        { type: 'clean', title: 'web', group: 'Images' },
        { type: 'clean', title: 'npm' },
        { type: 'clean', title: 'api', group: 'Images', scope: 'the `latest` tag' },
      ]),
    );
    assert.deepEqual(
      groups.map(({ title, fields }) => [title, fields.map((field) => field.title)]),
      [
        ['Images', ['web', 'api · the `latest` tag']],
        ['', ['npm']],
      ],
    );
  });

  it('says what to do only when there is something to do', () => {
    const texts = { 'when-found': 'Revoke it.', 'when-failed': 'Run it again.', note: 'Weekly.' };
    const lines = fieldGroups(
      read([
        { type: 'clean', title: 'A', ...texts },
        { type: 'found', title: 'B', ...texts },
        { type: 'failed', title: 'C', ...texts },
      ]),
    ).flatMap(({ fields }) => fields.map((field) => field.lines.slice(1)));
    assert.deepEqual(lines, [['Weekly.'], ['Revoke it.', 'Weekly.'], ['Run it again.', 'Weekly.']]);
  });

  it('takes the bold out of a title, which is bold already', () => {
    const [group] = fieldGroups(read([{ type: 'clean', title: 'The *main* scan' }]));
    assert.equal(group?.fields[0]?.title, 'The main scan');
  });
});
