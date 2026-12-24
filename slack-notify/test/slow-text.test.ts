// Text that a regular expression with two ways to read it takes minutes or years for.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ShapeError } from '#slack-notify/errors';
import { FORMATS } from '#slack-notify/formats';
import { Shape } from '#slack-notify/shape';
import { fixFromVulnerable } from '#slack-notify/versions';
import { scopeOf } from '#slack-notify-test/fakes';

const LENGTH = 50_000;
const MAX_MS = 1000;
const SPACES = ' '.repeat(LENGTH);

/** Reads a report, which can be one that the format refuses. */
function read(name: string, content: string): void {
  const format = FORMATS[name] ?? assert.fail(name);
  try {
    format.read(content, new Shape({}, 'the part'), scopeOf());
  } catch (error) {
    assert.ok(error instanceof ShapeError, String(error));
  }
}

const TEXTS: Readonly<Record<string, () => unknown>> = {
  'a range of versions': () => fixFromVulnerable(`<1.0.0${SPACES}x`, ['0.9.0']),
  'a line of docker scout': () => {
    const message = { text: `Package: pkg:npm/demo@1.0.0\na${SPACES}!` };
    const tool = { driver: { name: 'docker scout', rules: [] } };
    read(
      'docker-scout',
      JSON.stringify({ runs: [{ tool, results: [{ ruleId: 'A-1', message }] }] }),
    );
  },
  'a line of bun pm ls': () => {
    read('bun-audit', `├${SPACES}x\n{}`);
    read('bun-audit', `├ a${'@1'.repeat(LENGTH)} x\n{}`);
  },
  'the start of a report of bun audit': () => {
    read('bun-audit', `${'\n'.repeat(LENGTH)}x{`);
  },
  'a note of cargo deny': () => {
    const notes = [`Solution: Upgrade to ${' (try '.repeat(LENGTH / 5)}\nx`];
    const fields = { severity: 'error', message: 'a', notes };
    const summary = { type: 'summary', fields: { advisories: { errors: 1, warnings: 0 } } };
    const lines = [{ type: 'diagnostic', fields }, summary];
    read('cargo-deny', lines.map((line) => JSON.stringify(line)).join('\n'));
  },
};

for (const [name, slow] of Object.entries(TEXTS)) {
  test(`${name} is read fast, whatever it has`, () => {
    const start = performance.now();
    slow();
    const ms = performance.now() - start;
    assert.ok(ms < MAX_MS, `${Math.round(ms)} ms`);
  });
}
