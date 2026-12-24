// An invented report format and an invented part for the tests of the security scan.
import assert from 'node:assert/strict';

import type { Finding, Report, ReportFormat } from '#slack-notify/finding';
import { type Merged, mergeFindings } from '#slack-notify/findings';
import type { PartResult, PartType } from '#slack-notify/part';
import { Shape } from '#slack-notify/shape';

const FINDING: Finding = {
  severity: 'HIGH',
  score: null,
  ids: ['CVE-2099-0001'],
  url: '',
  title: '',
  package: 'demo-lib',
  installed: ['1.0.0'],
  fix: '1.0.1',
  advice: '',
  where: [],
};

export function finding(given: Partial<Finding> = {}): Finding {
  return { ...FINDING, ...given };
}

/** The problems of `findings`, which one part reports. */
export function merge(...findings: readonly Finding[]): readonly Merged[] {
  return mergeFindings(findings.map((one) => ({ finding: one, source: 'Demo', public: false })));
}

/** The problem of `findings`, which have to be the same. */
export function mergeOne(...findings: readonly Finding[]): Merged {
  const [merged, ...others] = merge(...findings);
  assert.ok(merged !== undefined);
  assert.equal(others.length, 0);
  return merged;
}

/** A file with a report of the format `demo`. */
export function reportFile(findings: readonly Finding[], given: Partial<Report> = {}): string {
  return JSON.stringify({ findings, scanned: '', incomplete: '', notes: [], ...given });
}

export const FORMATS: Readonly<Record<string, ReportFormat>> = {
  demo: {
    keys: ['strict'],
    read: (content) => {
      const report = Shape.parse(content, 'the report');
      report.at('findings').items();
      return report.value as Report;
    },
  },
  broken: {
    keys: [],
    read: () => {
      throw new TypeError('a defect with a private value');
    },
  },
};

/** A part whose result is its `result` option. */
export const GIVEN: PartType = {
  keys: ['result'],
  evaluate: (part) => ({
    produced: true,
    phrases: [],
    lines: [':white_check_mark: Fine.'],
    findings: [],
    lists: [],
    ...(part.maybe('result')?.value as Partial<PartResult> | undefined),
  }),
};
