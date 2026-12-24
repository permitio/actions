// What the runner of GitHub gives a step and takes from it: inputs, files, outputs and annotations.
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

import { InputError } from '#slack-notify/errors';
import type { ReportFile } from '#slack-notify/message';
import type { Env } from '#slack-notify/run';

export function input(env: Env, name: string): string {
  return env[`INPUT_${name.toUpperCase()}`]?.trim() ?? '';
}

/** One of `values`. A blank input, such as an expression without a value, is the first of them. */
export function choice<const T extends string>(env: Env, name: string, values: readonly T[]): T {
  const value = input(env, name);
  const found = value === '' ? values[0] : values.find((known) => known === value);
  if (found === undefined) {
    throw new InputError(`The ${name} input is not one of ${values.join(', ')}.`);
  }
  return found;
}

export function flag(env: Env, name: string): boolean {
  return choice(env, name, ['false', 'true']) === 'true';
}

export function annotation(
  kind: 'error' | 'warning' | 'notice',
  title: string,
  text: string,
): string {
  const escaped = text.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
  return `::${kind} title=${title}::${escaped}`;
}

export function setOutput(env: Env, name: string, value: string): void {
  const file = env['GITHUB_OUTPUT'] ?? '';
  if (file !== '') {
    const end = randomUUID();
    appendFileSync(file, `${name}<<${end}\n${value}\n${end}\n`);
  }
}

/** More than any report has, and less than what ends the step without a message. */
const MAX_REPORT_BYTES = 100_000_000;

function isInside(folder: string, file: string): boolean {
  if (!existsSync(folder)) {
    return false;
  }
  const path = relative(realpathSync(folder), file);
  return path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

/** Why `file` is not read, or null. An artifact can have a link to any file of the runner. */
function refusal(env: Env, file: string): string | null {
  const folders = [env['GITHUB_WORKSPACE'] ?? '.', env['RUNNER_TEMP'] ?? '', '/tmp'];
  if (!folders.some((folder) => isInside(folder, file))) {
    return 'it is not in the workspace or a temporary folder';
  }
  const stats = statSync(file);
  if (!stats.isFile()) {
    return 'it is not a file';
  }
  return stats.size > MAX_REPORT_BYTES ? 'it has more than 100 MB' : null;
}

/** Reads a file by its path in the workspace, or by an absolute one in a temporary folder. */
export function readReport(env: Env, path: string): ReportFile {
  try {
    const file = realpathSync(resolve(env['GITHUB_WORKSPACE'] ?? '.', path));
    const why = refusal(env, file);
    return why === null
      ? { state: 'read', content: readFileSync(file, 'utf8') }
      : { state: 'unreadable', why };
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? String(error.code) : 'unknown error';
    return code === 'ENOENT'
      ? { state: 'missing' }
      : { state: 'unreadable', why: `it could not be opened (${code})` };
  }
}

export function addSummary(env: Env, markdown: string): void {
  const file = env['GITHUB_STEP_SUMMARY'] ?? '';
  if (file !== '' && markdown !== '') {
    appendFileSync(file, `${markdown}\n`);
  }
}
