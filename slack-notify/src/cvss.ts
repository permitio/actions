// CVSS scores, for the tools that write only a vector: https://www.first.org/cvss/
import { cvss4Score } from '#slack-notify/cvss4';
import type { Finding, Severity } from '#slack-notify/finding';

const IMPACT = { H: 0.56, L: 0.22, N: 0 };

/** The weights of the base metrics of CVSS v3, section 7.4 of its specification. */
const WEIGHTS: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  AV: { N: 0.85, A: 0.62, L: 0.55, P: 0.2 },
  AC: { L: 0.77, H: 0.44 },
  PR: { N: 0.85, L: 0.62, H: 0.27 },
  UI: { N: 0.85, R: 0.62 },
  C: IMPACT,
  I: IMPACT,
  A: IMPACT,
};
const PRIVILEGES_CHANGED_SCOPE: Readonly<Record<string, number>> = { N: 0.85, L: 0.68, H: 0.5 };

const V3_PREFIX = /^CVSS:3\.[01]\//u;

/** Rounds up to a tenth, as the specification does it with whole numbers. */
function roundUp(value: number): number {
  return Math.ceil(Math.round(value * 100_000) / 10_000) / 10;
}

function cvss3Score(vector: string): number | null {
  const metrics = new Map(
    vector.split('/').map((part) => {
      const [name = '', value = ''] = part.split(':');
      return [name, value];
    }),
  );
  const scope = metrics.get('S');
  const weights = Object.entries(WEIGHTS).map(([name, values]) => {
    const table = name === 'PR' && scope === 'C' ? PRIVILEGES_CHANGED_SCOPE : values;
    const value = metrics.get(name) ?? '';
    return Object.hasOwn(table, value) ? (table[value] ?? Number.NaN) : Number.NaN;
  });
  const [av = 0, ac = 0, pr = 0, ui = 0, ...impacts] = weights;
  if (weights.some((weight) => Number.isNaN(weight)) || (scope !== 'U' && scope !== 'C')) {
    return null;
  }
  const base = 1 - impacts.reduce((left, impact) => left * (1 - impact), 1);
  const changed = scope === 'C';
  const impact = changed ? 7.52 * (base - 0.029) - 3.25 * (base - 0.02) ** 15 : 6.42 * base;
  if (impact <= 0) {
    return 0;
  }
  const total = impact + 8.22 * av * ac * pr * ui;
  return roundUp(Math.min(changed ? 1.08 * total : total, 10));
}

/** The score of a CVSS v3.0, v3.1 or v4.0 vector, or null for anything else. */
export function cvssScore(vector: string): number | null {
  return V3_PREFIX.test(vector) ? cvss3Score(vector) : cvss4Score(vector);
}

function severityOf(score: number): Severity {
  if (score >= 9) {
    return 'CRITICAL';
  }
  if (score >= 7) {
    return 'HIGH';
  }
  return score >= 4 ? 'MEDIUM' : 'LOW';
}

/** What a score says about a finding. A score of 0, which some tools write for none, is none. */
export function rated(score: number | null): Pick<Finding, 'severity' | 'score'> {
  return score === null || score <= 0
    ? { severity: 'UNKNOWN', score: null }
    : { severity: severityOf(score), score };
}
