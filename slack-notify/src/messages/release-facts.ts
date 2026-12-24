// What a release is: its tag, its version and its kind. The event gives them unless the
// configuration does. They are checked only before a release is announced, because a bad tag is one
// of the reasons why a release fails.
import { types } from 'node:util';
import { runInNewContext } from 'node:vm';

import { optional } from '#slack-notify/common';
import { InputError } from '#slack-notify/errors';
import { plain, type Scope } from '#slack-notify/scope';
import type { Shape } from '#slack-notify/shape';
import { codeSpan, oneLine, urlPart } from '#slack-notify/text';

export interface Release {
  readonly tag: string;
  /** The tag without its `v`, or the whole tag when that is not a version. */
  readonly version: string;
  /** What GitHub calls it: the name of the release, or the tag. */
  readonly title: string;
  readonly url: string;
  /** Whether a published release started this run, so that its page is there. */
  readonly fromEvent: boolean;
}

interface Version {
  readonly major: string;
  readonly preRelease: boolean;
  /** `rc` of `1.2.3-rc.1` and of `1.2.3rc1`, or empty. */
  readonly stage: string;
}

const NUMBER = String.raw`(?:0|[1-9]\d*)`;
const IDENTIFIER = String.raw`(?:${NUMBER}|\d*[A-Za-z-][\dA-Za-z-]*)`;
// Semantic versioning without build metadata, or the parts that a Python version can have.
const VERSION = new RegExp(
  String.raw`^(?<major>${NUMBER})\.${NUMBER}\.${NUMBER}(?:` +
    String.raw`-(?<suffix>${IDENTIFIER}(?:\.${IDENTIFIER})*)|` +
    String.raw`(?<python>(?:a|b|rc)${NUMBER})?(?:\.post${NUMBER})?(?<dev>\.dev${NUMBER})?)$`,
  'u',
);
const STAGE = /^[a-z]+/iu;
const DIGEST = /^sha256:[0-9a-f]{64}$/u;
const BRANCH = /^\S+$/u;
const PATTERN_TIMEOUT = 1000;
const TIMED_OUT = 'ERR_SCRIPT_EXECUTION_TIMEOUT';
const KINDS: ReadonlyMap<string, string> = new Map([
  ['a', 'an alpha pre-release'],
  ['alpha', 'an alpha pre-release'],
  ['b', 'a beta pre-release'],
  ['beta', 'a beta pre-release'],
  ['rc', 'a release candidate'],
]);

function parseVersion(text: string): Version | null {
  const groups = VERSION.exec(text)?.groups;
  if (groups === undefined) {
    return null;
  }
  const part = groups['suffix'] ?? groups['python'] ?? '';
  return {
    major: groups['major'] ?? '',
    preRelease: part !== '' || groups['dev'] !== undefined,
    stage: STAGE.exec(part)?.[0] ?? '',
  };
}

export function isVersion(text: string): boolean {
  return parseVersion(text) !== null;
}

function withoutV(tag: string): string {
  return tag.replace(/^v/u, '');
}

export function readRelease(scope: Scope, config: Shape): Release {
  const { run, event } = scope;
  const published = plain(scope, '{github.event.release.tag_name}');
  const pushed = run.refType === 'tag' ? run.ref : '';
  const tag = optional(scope, config, 'tag') ?? (published === '' ? pushed : published);
  if (tag === '') {
    throw new InputError('This run is not of a release or a tag, so config.tag has to name one.');
  }
  const fromTag = isVersion(withoutV(tag)) ? withoutV(tag) : tag;
  const title = plain(scope, '{github.event.release.name}');
  return {
    tag,
    version: optional(scope, config, 'version') ?? fromTag,
    title: oneLine(title) === '' ? tag : title,
    url: `${run.repoUrl}/releases/tag/${urlPart(tag)}`,
    fromEvent: event.maybe('release') !== null,
  };
}

/** The value of an option that a job sets when it passes, or null when there is no such option. */
function promised(scope: Scope, config: Shape, key: string): string | null {
  const value = optional(scope, config, key);
  if (value === null && config.maybe(key) !== null) {
    throw new InputError(`config.${key} is empty, although every job passed.`);
  }
  return value;
}

/** Whether `url` is the page of `release` in this repository. GitHub encodes the tag in it. */
function isPageOf(url: string, release: Release): boolean {
  try {
    return decodeURIComponent(url) === decodeURIComponent(release.url);
  } catch {
    return false;
  }
}

function compiled(pattern: string): RegExp {
  try {
    return new RegExp(`^(?:${pattern})$`, 'u');
  } catch {
    throw new InputError('config.tag-pattern is not a regular expression.');
  }
}

/** Whether the tag has the pattern. A careless pattern can take years on a tag made for it. */
function matchesPattern(tag: string, config: Shape): boolean {
  const pattern = compiled(config.maybe('tag-pattern')?.filled() ?? '.*');
  try {
    const limit = { timeout: PATTERN_TIMEOUT };
    const matches: unknown = runInNewContext('pattern.test(tag)', { pattern, tag }, limit);
    return matches === true;
  } catch (error) {
    // It is no instance of the Error of this file, because it comes from the other context.
    if (types.isNativeError(error) && 'code' in error && error.code === TIMED_OUT) {
      throw new InputError('config.tag-pattern takes too long to check this tag.');
    }
    throw error;
  }
}

/** Checks that the tag, the version and the page agree. The version is null for another tag. */
function checkVersion(scope: Scope, config: Shape, release: Release): Version | null {
  const own = promised(scope, config, 'version');
  const version = parseVersion(release.version);
  const fromTag = withoutV(release.tag).replace(/\+.*$/u, '');
  if (own !== null && (version === null || own !== fromTag)) {
    throw new InputError('Every job passed, but config.version is not the version of the tag.');
  }
  if (!matchesPattern(release.tag, config)) {
    throw new InputError('Every job passed, but the tag does not match config.tag-pattern.');
  }
  if (release.fromEvent && !isPageOf(plain(scope, '{github.event.release.html_url}'), release)) {
    throw new InputError('The URL of the release is not of this repository and this tag.');
  }
  return version;
}

/** The mark of the release, which has to agree with the tag unless the configuration gives it. */
function isPreRelease(scope: Scope, config: Shape, version: Version | null): boolean {
  const own = promised(scope, config, 'pre-release');
  const mark = own ?? plain(scope, '{github.event.release.prerelease}');
  if (mark === '') {
    if (version === null) {
      throw new InputError('The tag is not a version, so config.pre-release has to give the mark.');
    }
    return version.preRelease;
  }
  if (mark !== 'true' && mark !== 'false') {
    throw new InputError('The pre-release mark of the release is not true or false.');
  }
  if (own === null && version !== null && (mark === 'true') !== version.preRelease) {
    throw new InputError('The tag and the pre-release mark of the release do not agree.');
  }
  return mark === 'true';
}

/** ` Its npm tag is `rc`.`, which has to be the one that the version calls for. */
function npmTag(scope: Scope, config: Shape, stage: string): string {
  const tag = promised(scope, config, 'npm-tag');
  if (tag === null) {
    return '';
  }
  if (tag === 'none') {
    return ' A newer release has taken its npm tag.';
  }
  if (tag !== stage) {
    throw new InputError('config.npm-tag is not the npm tag of this version.');
  }
  return ` Its npm tag is ${codeSpan(tag)}.`;
}

export interface Kind {
  readonly preRelease: boolean;
  /** Whether it is from another branch than the default one. */
  readonly maintenance: boolean;
  /** `a release candidate from `main`.`, as mrkdwn. */
  readonly text: string;
}

/** Checks a release that every job passed, and says what kind it is. */
export function readKind(scope: Scope, config: Shape, release: Release): Kind {
  const version = checkVersion(scope, config, release);
  const preRelease = isPreRelease(scope, config, version);
  const branch = promised(scope, config, 'branch');
  if (branch !== null && !BRANCH.test(branch)) {
    throw new InputError('config.branch is not the name of a branch.');
  }
  const main = plain(scope, '{github.event.repository.default_branch}');
  const maintenance = branch !== null && main !== '' && branch !== main;
  const latest = optional(scope, config, 'latest');
  const isLatest = latest === release.tag;
  const stage = version?.stage ?? '';

  let kind = 'a stable release';
  let rest = '';
  if (preRelease) {
    kind = KINDS.get(stage.toLowerCase()) ?? 'a pre-release';
  } else if (maintenance) {
    kind = version === null ? 'a maintenance release' : `a ${version.major}.x maintenance release`;
  } else if (isLatest) {
    kind = 'the Latest release';
  } else if (latest !== null) {
    rest = ' that is not marked Latest';
  } else if (config.maybe('latest') !== null) {
    rest = '; whether it is the Latest release could not be read';
  }
  if (isLatest && (preRelease || maintenance)) {
    rest = ', but GitHub marks it as the Latest release';
  }
  const from = branch === null ? '' : ` from ${codeSpan(branch)}`;
  const npm = npmTag(scope, config, preRelease ? stage : 'latest');
  return { preRelease, maintenance, text: `${kind}${from}${rest}.${npm}` };
}

/** The digest of what was published, or null when the configuration has none. */
export function readDigest(scope: Scope, config: Shape): string | null {
  const digest = promised(scope, config, 'digest');
  if (digest !== null && !DIGEST.test(digest)) {
    throw new InputError('config.digest is not sha256: and 64 hexadecimal digits.');
  }
  return digest;
}
