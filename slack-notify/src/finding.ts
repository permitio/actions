import type { Scope } from '#slack-notify/scope';
import type { Shape } from '#slack-notify/shape';

/** From the worst; UNKNOWN is a finding that nobody rated. */
export const SEVERITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'UNKNOWN'] as const;
export type Severity = (typeof SEVERITIES)[number];

/** One problem that a scanner found. Every text is as the scanner wrote it, not escaped. */
export interface Finding {
  readonly severity: Severity;
  /** The CVSS score, or null. */
  readonly score: number | null;
  /** Every ID and alias; the first is the one to show. Findings that share one are the same. */
  readonly ids: readonly string[];
  /** Where to read about it, or empty. */
  readonly url: string;
  readonly title: string;
  /** Empty for a finding that is not about a package. */
  readonly package: string;
  readonly installed: readonly string[];
  /** The version that fixes it, null when there is none yet; absent when that does not apply. */
  readonly fix?: string | null;
  /** What to do, when it is more than an update to `fix`. */
  readonly advice: string;
  /** The files, images or lockfiles that have it. */
  readonly where: readonly string[];
  /** Whether only development needs the package there; absent when the report does not say. */
  readonly development?: boolean;
  /** Whether the code calls what is vulnerable; absent when the report does not say. */
  readonly called?: boolean;
  /** The name of the report that has it, set by a part that reads several. */
  readonly report?: string;
  /** Set by a scanner or a report that decides itself; else the severity decides. */
  readonly level?: 'alert' | 'notice';
}

/** What a report of a scanner says. */
export interface Report {
  readonly findings: readonly Finding[];
  /** What the scanner read, such as `1862 packages`, or empty when the report does not say. */
  readonly scanned: string;
  /** Why this result does not cover everything, or empty. It is not escaped. */
  readonly incomplete: string;
  /** Things to know that are not findings, such as `3 unmaintained crates`. Not escaped. */
  readonly notes: readonly string[];
}

/** Reads the report of one scanner. */
export interface ReportFormat {
  /** The options that a part with this report has besides the common ones. */
  readonly keys: readonly string[];
  /**
   * Throws a ShapeError when `content` is not a report of this scanner. A report that shows that
   * nothing was scanned is not a clean one: it throws too, or says so in `incomplete`.
   */
  readonly read: (content: string, part: Shape, scope: Scope) => Report;
}

/** What several findings of one problem say of `development`: one that denies it wins. */
export function onlyDevelopment(findings: readonly Finding[]): boolean | undefined {
  const said = findings.map(({ development }) => development);
  return said.includes(false) ? false : said.find((one) => one !== undefined);
}

export function worst(severities: readonly Severity[]): Severity {
  return SEVERITIES.find((severity) => severities.includes(severity)) ?? 'UNKNOWN';
}
