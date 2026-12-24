import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { test, type TestContext } from 'node:test';

import { InputError } from '#slack-notify/errors';
import {
  addSummary,
  annotation,
  choice,
  flag,
  input,
  readReport,
  setOutput,
} from '#slack-notify/runner';

function directory(context: TestContext): string {
  const root = mkdtempSync(join(tmpdir(), 'slack-notify-'));
  context.after(() => rmSync(root, { recursive: true }));
  return root;
}

function chosen(value: string): string {
  return choice({ 'INPUT_IF-NO-WEBHOOK': value }, 'if-no-webhook', ['error', 'warn']);
}

test('an input has the name that the runner gives it', () => {
  assert.equal(input({ 'INPUT_WEBHOOK-URL': ' a \n' }, 'webhook-url'), 'a');
  assert.equal(input({}, 'webhook-url'), '');
});

test('a choice is one of its values, and the first when it is blank', () => {
  assert.equal(chosen('warn'), 'warn');
  assert.equal(chosen(' '), 'error');
  assert.throws(
    () => chosen('planted'),
    new InputError('The if-no-webhook input is not one of error, warn.'),
  );
});

test('a flag is true or false, and nothing else', () => {
  assert.equal(flag({ 'INPUT_DRY-RUN': 'true' }, 'dry-run'), true);
  assert.equal(flag({ 'INPUT_DRY-RUN': 'false' }, 'dry-run'), false);
  assert.equal(flag({}, 'dry-run'), false);
  assert.throws(
    () => flag({ 'INPUT_DRY-RUN': 'yes' }, 'dry-run'),
    new InputError('The dry-run input is not one of false, true.'),
  );
});

test('an annotation is one line', () => {
  assert.equal(
    annotation('error', 'A title', '100% a\r\nb::notice::c'),
    '::error title=A title::100%25 a%0D%0Ab::notice::c',
  );
});

test('an output can have lines, also ones that look like the end of it', (context) => {
  const file = join(directory(context), 'output');
  setOutput({ GITHUB_OUTPUT: file }, 'outcome', 'posted');
  setOutput({ GITHUB_OUTPUT: file }, 'payload', 'a\nEOF\nlevel=ok');
  assert.match(
    readFileSync(file, 'utf8'),
    /^outcome<<(\S{36})\nposted\n\1\npayload<<(\S{36})\na\nEOF\nlevel=ok\n\2\n$/u,
  );
  assert.doesNotThrow(() => setOutput({}, 'outcome', 'posted'));
});

test('the summary of the job grows', (context) => {
  const file = join(directory(context), 'summary');
  addSummary({ GITHUB_STEP_SUMMARY: file }, '# One');
  addSummary({ GITHUB_STEP_SUMMARY: file }, '');
  addSummary({ GITHUB_STEP_SUMMARY: file }, '# Two');
  assert.equal(readFileSync(file, 'utf8'), '# One\n# Two\n');
  assert.doesNotThrow(() => addSummary({}, '# One'));
});

test('a report is read from the workspace', (context) => {
  const root = directory(context);
  const env = { GITHUB_WORKSPACE: root };
  writeFileSync(join(root, 'report.json'), '{}');
  mkdirSync(join(root, 'folder'));
  assert.deepEqual(readReport(env, 'report.json'), { state: 'read', content: '{}' });
  assert.deepEqual(readReport(env, 'other.json'), { state: 'missing' });
  assert.deepEqual(readReport(env, 'folder'), { state: 'unreadable', why: 'it is not a file' });
});

test('a report can be in a temporary folder, and nowhere else', (context) => {
  const root = directory(context);
  const env = { GITHUB_WORKSPACE: root, RUNNER_TEMP: directory(context) };
  const report = join(env.RUNNER_TEMP, 'report.json');
  writeFileSync(report, '{}');
  symlinkSync(report, join(root, 'report.json'));
  for (const path of [report, 'report.json']) {
    assert.deepEqual(readReport(env, path), { state: 'read', content: '{}' });
  }

  const other = import.meta.filename;
  symlinkSync(other, join(root, 'link.json'));
  symlinkSync(import.meta.dirname, join(root, 'linked'));
  const why = 'it is not in the workspace or a temporary folder';
  for (const path of [other, relative(realpathSync(root), other), 'link.json', 'linked/fakes.ts']) {
    assert.deepEqual(readReport(env, path), { state: 'unreadable', why }, path);
  }
});

test('a report that cannot be read whole is refused', (context) => {
  const root = directory(context);
  const env = { GITHUB_WORKSPACE: root };
  writeFileSync(join(root, 'huge.json'), '');
  truncateSync(join(root, 'huge.json'), 100_000_001);
  assert.deepEqual(readReport(env, 'huge.json'), {
    state: 'unreadable',
    why: 'it has more than 100 MB',
  });
  symlinkSync('loop.json', join(root, 'loop.json'));
  assert.deepEqual(readReport(env, 'loop.json'), {
    state: 'unreadable',
    why: 'it could not be opened (ELOOP)',
  });
});
