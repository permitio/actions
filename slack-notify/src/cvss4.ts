// The score of a CVSS v4.0 vector. The tables and the method are those of the calculator of FIRST
// and Red Hat, https://github.com/FIRSTdotorg/cvss-v4-calculator, which has this licence:
//
// Copyright (c) 2023 FIRST.ORG, Inc., Red Hat, and contributors
//
// Redistribution and use in source and binary forms, with or without modification, are permitted
// provided that the following conditions are met:
//
// 1. Redistributions of source code must retain the above copyright notice, this list of
//    conditions and the following disclaimer.
//
// 2. Redistributions in binary form must reproduce the above copyright notice, this list of
//    conditions and the following disclaimer in the documentation and/or other materials provided
//    with the distribution.
//
// THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR
// IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND
// FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR
// CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
// CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
// SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
// THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR
// OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
// POSSIBILITY OF SUCH DAMAGE.

const VECTOR = new RegExp(
  [
    '^CVSS:4[.]0/AV:[NALP]/AC:[LH]/AT:[NP]/PR:[NLH]/UI:[NPA]',
    '/VC:[HLN]/VI:[HLN]/VA:[HLN]/SC:[HLN]/SI:[HLN]/SA:[HLN]',
    '(/E:[XAPU])?(/CR:[XHML])?(/IR:[XHML])?(/AR:[XHML])?',
    '(/MAV:[XNALP])?(/MAC:[XLH])?(/MAT:[XNP])?(/MPR:[XNLH])?(/MUI:[XNPA])?',
    '(/MVC:[XHLN])?(/MVI:[XHLN])?(/MVA:[XHLN])?(/MSC:[XHLN])?(/MSI:[XSHLN])?(/MSA:[XSHLN])?',
    '(/S:[XNP])?(/AU:[XNY])?(/R:[XAUI])?(/V:[XDC])?(/RE:[XLMH])?',
    '(/U:(X|Clear|Green|Amber|Red))?$',
  ].join(''),
  'u',
);

/** The score of each set of levels: a digit for each of the classes EQ1 to EQ6. */
const SCORES: ReadonlyMap<string, number> = new Map(
  `
  000000:10 000001:9.9 000010:9.8 000011:9.5 000020:9.5 000021:9.2 000100:10 000101:9.6 000110:9.3
  000111:8.7 000120:9.1 000121:8.1 000200:9.3 000201:9 000210:8.9 000211:8 000220:8.1 000221:6.8
  001000:9.8 001001:9.5 001010:9.5 001011:9.2 001020:9 001021:8.4 001100:9.3 001101:9.2 001110:8.9
  001111:8.1 001120:8.1 001121:6.5 001200:8.8 001201:8 001210:7.8 001211:7 001220:6.9 001221:4.8
  002001:9.2 002011:8.2 002021:7.2 002101:7.9 002111:6.9 002121:5 002201:6.9 002211:5.5 002221:2.7
  010000:9.9 010001:9.7 010010:9.5 010011:9.2 010020:9.2 010021:8.5 010100:9.5 010101:9.1 010110:9
  010111:8.3 010120:8.4 010121:7.1 010200:9.2 010201:8.1 010210:8.2 010211:7.1 010220:7.2
  010221:5.3 011000:9.5 011001:9.3 011010:9.2 011011:8.5 011020:8.5 011021:7.3 011100:9.2
  011101:8.2 011110:8 011111:7.2 011120:7 011121:5.9 011200:8.4 011201:7 011210:7.1 011211:5.2
  011220:5 011221:3 012001:8.6 012011:7.5 012021:5.2 012101:7.1 012111:5.2 012121:2.9 012201:6.3
  012211:2.9 012221:1.7 100000:9.8 100001:9.5 100010:9.4 100011:8.7 100020:9.1 100021:8.1
  100100:9.4 100101:8.9 100110:8.6 100111:7.4 100120:7.7 100121:6.4 100200:8.7 100201:7.5
  100210:7.4 100211:6.3 100220:6.3 100221:4.9 101000:9.4 101001:8.9 101010:8.8 101011:7.7
  101020:7.6 101021:6.7 101100:8.6 101101:7.6 101110:7.4 101111:5.8 101120:5.9 101121:5 101200:7.2
  101201:5.7 101210:5.7 101211:5.2 101220:5.2 101221:2.5 102001:8.3 102011:7 102021:5.4 102101:6.5
  102111:5.8 102121:2.6 102201:5.3 102211:2.1 102221:1.3 110000:9.5 110001:9 110010:8.8 110011:7.6
  110020:7.6 110021:7 110100:9 110101:7.7 110110:7.5 110111:6.2 110120:6.1 110121:5.3 110200:7.7
  110201:6.6 110210:6.8 110211:5.9 110220:5.2 110221:3 111000:8.9 111001:7.8 111010:7.6 111011:6.7
  111020:6.2 111021:5.8 111100:7.4 111101:5.9 111110:5.7 111111:5.7 111120:4.7 111121:2.3
  111200:6.1 111201:5.2 111210:5.7 111211:2.9 111220:2.4 111221:1.6 112001:7.1 112011:5.9 112021:3
  112101:5.8 112111:2.6 112121:1.5 112201:2.3 112211:1.3 112221:0.6 200000:9.3 200001:8.7
  200010:8.6 200011:7.2 200020:7.5 200021:5.8 200100:8.6 200101:7.4 200110:7.4 200111:6.1
  200120:5.6 200121:3.4 200200:7 200201:5.4 200210:5.2 200211:4 200220:4 200221:2.2 201000:8.5
  201001:7.5 201010:7.4 201011:5.5 201020:6.2 201021:5.1 201100:7.2 201101:5.7 201110:5.5
  201111:4.1 201120:4.6 201121:1.9 201200:5.3 201201:3.6 201210:3.4 201211:1.9 201220:1.9
  201221:0.8 202001:6.4 202011:5.1 202021:2 202101:4.7 202111:2.1 202121:1.1 202201:2.4 202211:0.9
  202221:0.4 210000:8.8 210001:7.5 210010:7.3 210011:5.3 210020:6 210021:5 210100:7.3 210101:5.5
  210110:5.9 210111:4 210120:4.1 210121:2 210200:5.4 210201:4.3 210210:4.5 210211:2.2 210220:2
  210221:1.1 211000:7.5 211001:5.5 211010:5.8 211011:4.5 211020:4 211021:2.1 211100:6.1 211101:5.1
  211110:4.8 211111:1.8 211120:2 211121:0.9 211200:4.6 211201:1.8 211210:1.7 211211:0.7 211220:0.8
  211221:0.2 212001:5.3 212011:2.4 212021:1.4 212101:2.4 212111:1.2 212121:0.5 212201:1 212211:0.3
  212221:0.1
`
    .trim()
    .split(/\s+/u)
    .map((entry) => [entry.slice(0, 6), Number(entry.slice(7))]),
);

/** The values of each metric that scores, from the most severe. */
const VALUES: Readonly<Record<string, string>> = {
  AV: 'NALP',
  AC: 'LH',
  AT: 'NP',
  PR: 'NLH',
  UI: 'NPA',
  VC: 'HLN',
  VI: 'HLN',
  VA: 'HLN',
  SC: 'SHLN',
  SI: 'SHLN',
  SA: 'SHLN',
  CR: 'HML',
  IR: 'HML',
  AR: 'HML',
};

/** What an unset metric counts as. */
const DEFAULTS: Readonly<Record<string, string>> = { E: 'A', CR: 'H', IR: 'H', AR: 'H' };

const IMPACTS = ['VC', 'VI', 'VA', 'SC', 'SI', 'SA'] as const;

/**
 * One level of a class, in steps from one value of a metric to the next: how far its most severe
 * vectors are below the most severe of the class, and how many steps the level has.
 */
interface Level {
  readonly from: number;
  readonly steps: number;
}

const EQ1: readonly Level[] = [
  { from: 0, steps: 1 },
  { from: 1, steps: 4 },
  { from: 3, steps: 5 },
];
const EQ2: readonly Level[] = [
  { from: 0, steps: 1 },
  { from: 1, steps: 2 },
];
/** The classes EQ3 and EQ6 depend on each other, so they have one level together. */
const EQ3_EQ6: Readonly<Record<string, Level>> = {
  '00': { from: 0, steps: 7 },
  '01': { from: 3, steps: 6 },
  '10': { from: 1, steps: 8 },
  '11': { from: 3, steps: 8 },
  '21': { from: 3, steps: 10 },
};
const EQ4: readonly Level[] = [
  { from: 1, steps: 6 },
  { from: 3, steps: 5 },
  { from: 6, steps: 4 },
];

type Metric = (name: string) => string;
type Levels = readonly [number, number, number, number, number, number];

/** Reads the value that counts: the modified one, else the one of the vector, else the default. */
function metricOf(vector: string): Metric {
  const values = new Map(
    vector.split('/').map((part) => {
      const [name = '', value = ''] = part.split(':');
      return [name, value === 'X' ? undefined : value];
    }),
  );
  return (name) => values.get(`M${name}`) ?? values.get(name) ?? DEFAULTS[name] ?? '';
}

function reachLevel(metric: Metric): number {
  const values = ['AV', 'PR', 'UI'].map((name) => metric(name));
  if (values.every((value) => value === 'N')) {
    return 0;
  }
  return values.includes('N') && metric('AV') !== 'P' ? 1 : 2;
}

function impactLevel(metric: Metric): number {
  if (metric('VC') === 'H' && metric('VI') === 'H') {
    return 0;
  }
  return ['VC', 'VI', 'VA'].some((name) => metric(name) === 'H') ? 1 : 2;
}

function laterLevel(metric: Metric): number {
  if (metric('SI') === 'S' || metric('SA') === 'S') {
    return 0;
  }
  return ['SC', 'SI', 'SA'].some((name) => metric(name) === 'H') ? 1 : 2;
}

function levelsOf(metric: Metric): Levels {
  const needed = ['C', 'I', 'A'].some(
    (name) => metric(`${name}R`) === 'H' && metric(`V${name}`) === 'H',
  );
  return [
    reachLevel(metric),
    metric('AC') === 'L' && metric('AT') === 'N' ? 0 : 1,
    impactLevel(metric),
    laterLevel(metric),
    'APU'.indexOf(metric('E')),
    needed ? 0 : 1,
  ];
}

/** The score when the class at `index` is one level less severe, or null when there is none. */
function lowerScore(levels: Levels, index: number): number | null {
  const lower = levels.map((level, at) => (at === index ? level + 1 : level));
  return SCORES.get(lower.join('')) ?? null;
}

/** EQ3 and EQ6 go down together: from 00 to the higher of 01 and 10, and from 01 and 10 to 11. */
function lowerImpactScore(levels: Levels): number | null {
  if (levels[5] === 1) {
    return lowerScore(levels, 2);
  }
  const byImpact = levels[2] === 0 ? lowerScore(levels, 2) : null;
  return Math.max(byImpact ?? 0, lowerScore(levels, 5) ?? 0);
}

/** How far the vector is below the most severe one of its level, from 0 to 1. */
function depth(metric: Metric, names: readonly string[], level: Level | undefined): number {
  if (level === undefined) {
    throw new Error('The tables of CVSS v4.0 have no level for a vector.');
  }
  const steps = names.map((name) => (VALUES[name] ?? '').indexOf(metric(name)));
  return (steps.reduce((sum, step) => sum + step, 0) - level.from) / level.steps;
}

/** The score, or null when `vector` is not a CVSS v4.0 vector. */
export function cvss4Score(vector: string): number | null {
  if (!VECTOR.test(vector)) {
    return null;
  }
  const metric = metricOf(vector);
  if (IMPACTS.every((name) => metric(name) === 'N')) {
    return 0;
  }
  const levels = levelsOf(metric);
  const [reach, difficulty, impact, later, , need] = levels;
  const score = SCORES.get(levels.join('')) ?? 0;
  const impacts = ['VC', 'VI', 'VA', 'CR', 'IR', 'AR'];
  const drops = [
    { lower: lowerScore(levels, 0), part: depth(metric, ['AV', 'PR', 'UI'], EQ1[reach]) },
    { lower: lowerScore(levels, 1), part: depth(metric, ['AC', 'AT'], EQ2[difficulty]) },
    { lower: lowerImpactScore(levels), part: depth(metric, impacts, EQ3_EQ6[`${impact}${need}`]) },
    { lower: lowerScore(levels, 3), part: depth(metric, ['SC', 'SI', 'SA'], EQ4[later]) },
    { lower: lowerScore(levels, 4), part: 0 },
  ].flatMap(({ lower, part }) => (lower === null ? [] : [(score - lower) * part]));
  const drop = drops.reduce((sum, one) => sum + one, 0) / Math.max(drops.length, 1);
  // The small addition keeps a half, such as 1.45, from being rounded down.
  return Math.round((score - drop + 1e-6) * 10) / 10;
}
