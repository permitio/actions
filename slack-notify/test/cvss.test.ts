import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { cvssScore, rated } from '#slack-notify/cvss';

const V4 = 'CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N';
// From a network next to it.
const NEAR = 'CVSS:4.0/AV:A';

describe('cvssScore', () => {
  // The scores that the `cvss` package of Python gives.
  const scores = {
    'CVSS:3.0/AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:H/A:H': 8.1,
    'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H': 9.8,
    'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H': 10,
    'CVSS:3.1/AV:L/AC:L/PR:L/UI:N/S:C/C:H/I:N/A:N': 6.5,
    'CVSS:3.1/AV:L/AC:H/PR:H/UI:R/S:C/C:L/I:N/A:N': 2.3,
    'CVSS:3.1/AV:L/AC:H/PR:H/UI:R/S:U/C:N/I:L/A:N': 1.8,
    'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N': 0,
    [`${V4}/VC:H/VI:H/VA:H/SC:H/SI:H/SA:H`]: 10,
    [`${V4}/VC:N/VI:N/VA:H/SC:N/SI:N/SA:N`]: 8.7,
    [`${V4}/VC:N/VI:N/VA:N/SC:N/SI:N/SA:N`]: 0,
    [`${NEAR}/AC:H/AT:P/PR:H/UI:A/VC:H/VI:H/VA:N/SC:L/SI:H/SA:L/E:P/IR:L/MSA:S/AU:Y`]: 6.9,
    [`${NEAR}/AC:H/AT:P/PR:L/UI:P/VC:N/VI:N/VA:L/SC:N/SI:N/SA:N`]: 1,
    [`${NEAR}/AC:L/AT:N/PR:L/UI:P/VC:H/VI:L/VA:H/SC:L/SI:L/SA:L/E:U`]: 1.9,
    [`${NEAR}/AC:H/AT:P/PR:H/UI:P/VC:N/VI:N/VA:L/SC:H/SI:N/SA:N/E:P/CR:X/MSA:S/R:A/V:X`]: 2.1,
    [`${NEAR}/AC:H/AT:N/PR:N/UI:N/VC:H/VI:L/VA:N/SC:H/SI:L/SA:N/E:P/MAV:N/MAC:H/MSA:S/S:P`]: 9.1,
    [`${NEAR}/AC:H/AT:P/PR:H/UI:P/VC:H/VI:H/VA:L/SC:H/SI:L/SA:H/E:U/CR:L/IR:M/MPR:N/MVA:L`]: 4.7,
  };
  for (const [vector, score] of Object.entries(scores)) {
    it(`gives ${vector} ${score}`, () => {
      assert.equal(cvssScore(vector), score);
    });
  }

  const invalid = {
    'an empty text': '',
    'CVSS v2': 'AV:N/AC:L/Au:N/C:P/I:P/A:P',
    'a v3 vector with the name of a method':
      'CVSS:3.1/AV:constructor/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H',
    'an unknown version': 'CVSS:5.0/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H',
    'a v3 vector without a metric': 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H',
    'a v3 vector without its scope': 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/C:H/I:H/A:H',
    'a v3 vector with an unknown value': 'CVSS:3.1/AV:Z/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H',
    'a v4 vector without a metric': `${V4}/VC:H/VI:H/VA:H/SC:N/SI:N`,
    'a v4 vector with an unknown metric': `${V4}/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N/ZZ:N`,
  };
  for (const [name, vector] of Object.entries(invalid)) {
    it(`gives ${name} no score`, () => {
      assert.equal(cvssScore(vector), null);
    });
  }
});

describe('rated', () => {
  const severities = [
    [10, 'CRITICAL'],
    [9, 'CRITICAL'],
    [8.9, 'HIGH'],
    [7, 'HIGH'],
    [6.9, 'MEDIUM'],
    [4, 'MEDIUM'],
    [3.9, 'LOW'],
    [0.1, 'LOW'],
  ] as const;
  for (const [score, severity] of severities) {
    it(`rates ${score} ${severity}`, () => {
      assert.deepEqual(rated(score), { severity, score });
    });
  }

  for (const score of [0, null]) {
    it(`does not rate ${score}`, () => {
      assert.deepEqual(rated(score), { severity: 'UNKNOWN', score: null });
    });
  }
});
