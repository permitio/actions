// Versions and ranges of versions, as package managers and advisories write them.
import type { Finding } from '#slack-notify/finding';

const VERSION = /^v?(\d+(?:\.(?:post)?\d+)*)([^+]*)/iu;
const NUMBER = /^\d+$/u;

interface Version {
  readonly release: readonly number[];
  /** Empty for a release. `-rc.1` and the `rc1` of Python are both `rc`, `1`. */
  readonly prerelease: readonly string[];
}

function parse(version: string): Version {
  const [, release = '0', rest = ''] = VERSION.exec(version.trim()) ?? [];
  return {
    release: release.split('.').map((part) => Number(part.replace(/^post/iu, ''))),
    prerelease: rest.match(/\d+|[a-z]+/giu) ?? [],
  };
}

function compareParts(a: string, b: string): number {
  if (NUMBER.test(a) && NUMBER.test(b)) {
    return Number(a) - Number(b);
  }
  if (NUMBER.test(a) !== NUMBER.test(b)) {
    return NUMBER.test(a) ? -1 : 1;
  }
  return Number(a > b) - Number(a < b);
}

function comparePrerelease(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) {
    return b.length - a.length;
  }
  for (const [index, part] of a.entries()) {
    const other = b[index];
    const difference = other === undefined ? 1 : compareParts(part, other);
    if (difference !== 0) {
      return difference;
    }
  }
  return a.length - b.length;
}

/** Orders versions: 1.9.0, 1.10.0-rc.1, 1.10.0. Build metadata does not count. */
export function compareVersions(a: string, b: string): number {
  const left = parse(a);
  const right = parse(b);
  for (let index = 0; index < Math.max(left.release.length, right.release.length); index += 1) {
    const difference = (left.release[index] ?? 0) - (right.release[index] ?? 0);
    if (difference !== 0) {
      return difference;
    }
  }
  return comparePrerelease(left.prerelease, right.prerelease);
}

/** Those of `versions` that are above `installed`, lowest first. */
export function above(installed: string, versions: readonly string[]): readonly string[] {
  return versions
    .filter((version) => compareVersions(version, installed) > 0)
    .toSorted((a, b) => compareVersions(a, b));
}

interface Bound {
  readonly operator: string;
  readonly version: string;
}

/** What one alternative of a range asks for: all of its bounds. */
type Bounds = readonly Bound[];

const BOUND = /(<=|>=|~>|<|>|=)?\s*v?(\d[^\s,|]*)/gu;

/** The alternatives of `>=1.0.0 <1.2.3 || >=2.0.0 <2.0.1`. */
function parseRange(range: string): readonly Bounds[] {
  const alternatives = range.replaceAll(/\s+/gu, ' ').split(/\|\|?/u);
  return alternatives.map((alternative) =>
    [...alternative.matchAll(BOUND)].map(([, operator = '=', version = '']) => ({
      operator,
      version,
    })),
  );
}

const HOLDS: Readonly<Record<string, (difference: number) => boolean>> = {
  '<': (difference) => difference < 0,
  '<=': (difference) => difference <= 0,
  '>': (difference) => difference > 0,
  '=': (difference) => difference === 0,
};

function isWithin(version: string, bounds: Bounds): boolean {
  return bounds.every(({ operator, version: bound }) => {
    const difference = compareVersions(version, bound);
    return HOLDS[operator]?.(difference) ?? difference >= 0;
  });
}

/** Those of the `installed` versions that are in `range`, or all when none of them is. */
export function installedIn(range: string, installed: readonly string[]): readonly string[] {
  const alternatives = parseRange(range);
  const affected = installed.filter((version) =>
    alternatives.some((bounds) => isWithin(version, bounds)),
  );
  return affected.length === 0 ? installed : affected;
}

/** The version that ends `bounds`, or the end of what follows when that one is vulnerable too. */
function endOf(bounds: Bounds, alternatives: readonly Bounds[]): string | undefined {
  const end = bounds.find(({ operator }) => operator === '<')?.version;
  const next = alternatives.find((other) => end !== undefined && isWithin(end, other));
  return next === undefined ? end : endOf(next, alternatives);
}

/**
 * The fix that a range of vulnerable versions implies: the upper bounds of its alternatives that
 * have one of the `installed` versions, or of all when none is known. `<=1.2.3` does not say which
 * version has the fix. The advice is the range when the fix and the versions do not say it all.
 */
export function fixFromVulnerable(
  range: string,
  installed: readonly string[],
): Pick<Finding, 'fix' | 'advice'> {
  if (range.trim() === '') {
    return { advice: '' };
  }
  const alternatives = parseRange(range);
  const affected = alternatives.filter((bounds) =>
    installed.some((version) => isWithin(version, bounds)),
  );
  const chosen = affected.length === 0 ? alternatives : affected;
  const upper = chosen.map((bounds) => endOf(bounds, alternatives));
  const fixes = [...new Set(upper.filter((version) => version !== undefined))];
  const isOpen = chosen.every((bounds) => bounds.every(({ operator }) => operator.startsWith('>')));
  const isSaid = installed.length > 0 && !upper.includes(undefined);
  return {
    ...(isOpen ? { fix: null } : {}),
    ...(fixes.length > 0 ? { fix: fixes.join(', ') } : {}),
    advice: isSaid ? '' : `Affected versions: ${range.trim()}`,
  };
}

const FLOORS: readonly string[] = ['>=', '~>', '='];

/**
 * The fix in a range of patched versions such as `>=1.2.3 <2.0.0 || >=2.0.1`: for each of the
 * `installed` versions the lowest one above it. Null when there is none; the range itself when it
 * has no lower bound.
 */
export function fixFromPatched(range: string, installed: readonly string[]): string | null {
  const floors = parseRange(range).flatMap((bounds) => {
    const versions = bounds
      .filter(({ operator }) => FLOORS.includes(operator))
      .map(({ version }) => version);
    return versions.toSorted((a, b) => compareVersions(a, b)).at(-1) ?? [];
  });
  if (floors.length === 0) {
    return range.trim();
  }
  const from = installed.length === 0 ? ['0'] : installed;
  const lowest = from.flatMap((version) => above(version, floors)[0] ?? []);
  return lowest.length === 0 ? null : [...new Set(lowest)].join(', ');
}
