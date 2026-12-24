// What the reports of package managers have in common.
import { type Finding, onlyDevelopment, worst } from '#slack-notify/finding';
import { parseHttps } from '#slack-notify/run';
import type { Scope } from '#slack-notify/scope';
import { Shape } from '#slack-notify/shape';
import { urlPart } from '#slack-notify/text';

/** Refuses what a tool writes in place of a result, or next to a part of one. */
export function refuseError(shape: Shape): Shape {
  return shape.maybe('error') === null && shape.maybe('errors') === null
    ? shape
    : shape.fail('has an error of the scanner');
}

export function parseReport(content: string): Shape {
  return refuseError(Shape.parse(content, 'report'));
}

/** The entries of an object with packages as its keys. An error gives a number, not the package. */
export function packageEntries(packages: Shape): readonly (readonly [string, Shape])[] {
  return packages
    .entries()
    .map(([name, { value }], index) => [name, new Shape(value, `${packages.path}[${index}]`)]);
}

/** The last part of the path of an https URL, or empty. */
export function lastSegment(url: string): string {
  return parseHttps(url)?.pathname.split('/').findLast(Boolean) ?? '';
}

export function osvUrl(id: string): string {
  return `https://osv.dev/vulnerability/${urlPart(id)}`;
}

/** The first line of a description in Markdown that is not a heading. */
export function firstLine(description: string): string {
  const lines = description.split('\n').map((line) => line.trim());
  return lines.find((line) => line !== '' && !line.startsWith('#')) ?? '';
}

/** A path as the repository has it, without the directory of the runner. */
export function placeOf(path: string, { env }: Scope): string {
  const place = path.replaceAll('\\', '/');
  const workspace = `${env['GITHUB_WORKSPACE'] ?? ''}/`;
  if (workspace !== '/' && place.startsWith(workspace)) {
    return place.slice(workspace.length);
  }
  return /^(?:[a-z]:)?\//iu.test(place) ? place.slice(place.lastIndexOf('/') + 1) : place;
}

function union(a: readonly string[], b: readonly string[]): readonly string[] {
  return [...new Set([...a, ...b])];
}

function merge(a: Finding, b: Finding): Finding {
  const fixes = union(a.fix?.split(', ') ?? [], b.fix?.split(', ') ?? []);
  const scores = [a.score, b.score].filter((score) => score !== null);
  const development = onlyDevelopment([a, b]);
  const advice = union(a.advice.split('; '), b.advice.split('; '));
  return {
    ...a,
    severity: worst([a.severity, b.severity]),
    score: scores.length === 0 ? null : Math.max(...scores),
    ids: union(a.ids, b.ids),
    installed: union(a.installed, b.installed),
    ...(fixes.length === 0 ? {} : { fix: fixes.join(', ') }),
    advice: advice.filter(Boolean).join('; '),
    where: union(a.where, b.where),
    ...(development === undefined ? {} : { development }),
  };
}

/** One finding for each advisory of a package, with all its versions and places. */
export function onePerAdvisory(findings: readonly Finding[]): readonly Finding[] {
  const merged = new Map<string, Finding>();
  for (const finding of findings) {
    const key = JSON.stringify([finding.package, finding.ids[0] ?? finding.title]);
    const known = merged.get(key);
    merged.set(key, known === undefined ? finding : merge(known, finding));
  }
  return [...merged.values()];
}
