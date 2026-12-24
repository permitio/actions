import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  above,
  compareVersions,
  fixFromPatched,
  fixFromVulnerable,
  installedIn,
} from '#slack-notify/versions';

describe('compareVersions', () => {
  it('orders releases by number and a prerelease before its release', () => {
    const sorted = [
      '0.9.0',
      '1.2.0-alpha',
      '1.2.0-alpha.1',
      '1.2.0-alpha.beta',
      '1.2.0-rc.2',
      '1.2.0-rc.10',
      '1.2.0',
      '1.10.0',
      '2.0rc1',
      '2.0',
      '2.0.post1',
    ];
    assert.deepEqual(
      sorted.toReversed().toSorted((a, b) => compareVersions(a, b)),
      sorted,
    );
  });

  it('takes versions that differ only in writing as the same', () => {
    assert.equal(compareVersions('v1.2.0', '1.2'), 0);
    assert.equal(compareVersions('1.2.0+build.7', '1.2.0'), 0);
    assert.equal(compareVersions('1.2.0-rc.1', '1.2rc1'), 0);
  });
});

describe('above', () => {
  it('gives the versions above the installed one, lowest first', () => {
    assert.deepEqual(above('1.9.0', ['2.0.0', '1.8.0', '1.10.0', '1.9.0']), ['1.10.0', '2.0.0']);
  });
});

describe('installedIn', () => {
  it('gives the versions in the range', () => {
    const installed = ['1.0.0', '1.2.3', '2.0.0', '2.0.1'];
    assert.deepEqual(installedIn('<1.2.3 || >=2.0.0 <2.0.1', installed), ['1.0.0', '2.0.0']);
    assert.deepEqual(installedIn('>1.0.0 <=1.2.3', installed), ['1.2.3']);
    assert.deepEqual(installedIn('=2.0.1', installed), ['2.0.1']);
  });

  it('gives all of them when none is in the range', () => {
    assert.deepEqual(installedIn('<1.0.0', ['1.0.0', '2.0.0']), ['1.0.0', '2.0.0']);
    assert.deepEqual(installedIn('', ['1.0.0']), ['1.0.0']);
  });
});

describe('fixFromVulnerable', () => {
  it('gives the end of the part of the range that has the installed version', () => {
    const range = '<1.2.3 || >=2.0.0 <2.0.1';
    assert.deepEqual(fixFromVulnerable(range, ['1.0.0']), { fix: '1.2.3', advice: '' });
    assert.deepEqual(fixFromVulnerable(range, ['1.0.0', '2.0.0']), {
      fix: '1.2.3, 2.0.1',
      advice: '',
    });
  });

  it('leaves out the parts of the range that no installed version is in', () => {
    const range = '<1.2.3 || >=2.0.0 <2.0.1 || >=3.0.0 <3.0.1';
    assert.equal(fixFromVulnerable(range, ['1.0.0', '3.0.0', '4.0.0']).fix, '1.2.3, 3.0.1');
  });

  it('gives every end and the range when no installed version is known', () => {
    assert.deepEqual(fixFromVulnerable('<1.2.3|>=2.0.0,<2.0.1', []), {
      fix: '1.2.3, 2.0.1',
      advice: 'Affected versions: <1.2.3|>=2.0.0,<2.0.1',
    });
  });

  it('does not take the start of the next vulnerable part as the fix', () => {
    const range = '>=1.0.0,<2.0.0|>=2.0.0,<2.1.0|>=2.1.0,<2.1.7|>=3.0.0,<3.0.1';
    assert.equal(fixFromVulnerable(range, []).fix, '2.1.7, 3.0.1');
    assert.equal(fixFromVulnerable(range, ['1.5.0']).fix, '2.1.7');
    const open = '>=1.0.0,<2.0.0|>=2.0.0';
    assert.deepEqual(fixFromVulnerable(open, ['1.5.0']), { advice: `Affected versions: ${open}` });
  });

  it('says that there is no fix when the range has no end', () => {
    assert.deepEqual(fixFromVulnerable('>=0.0.0', ['1.0.0']), {
      fix: null,
      advice: 'Affected versions: >=0.0.0',
    });
    assert.equal(fixFromVulnerable('*', ['1.0.0']).fix, null);
  });

  it('does not know the fix when the range has only its last vulnerable version', () => {
    for (const range of ['<=1.2.3', '=1.2.3', '>=1.0.0 <=1.2.3', '<=1.2.3 || >=1.2.3']) {
      assert.deepEqual(fixFromVulnerable(range, ['1.2.3']), {
        advice: `Affected versions: ${range}`,
      });
    }
  });

  it('gives nothing without a range', () => {
    assert.deepEqual(fixFromVulnerable(' ', ['1.0.0']), { advice: '' });
  });
});

describe('fixFromPatched', () => {
  it('gives the lowest patched version above each installed one', () => {
    const range = '>=1.2.3 <2.0.0 || >=2.0.1';
    assert.equal(fixFromPatched(range, ['1.0.0']), '1.2.3');
    assert.equal(fixFromPatched(range, ['2.0.0']), '2.0.1');
    assert.equal(fixFromPatched(range, ['1.0.0', '1.1.0', '2.0.0']), '1.2.3, 2.0.1');
    assert.equal(fixFromPatched(range, []), '1.2.3');
  });

  it('reads the ranges of Ruby', () => {
    assert.equal(fixFromPatched('~> 1.2.3, >= 1.2.3.1 || >= 2.0.1', ['1.2.0']), '1.2.3.1');
    assert.equal(fixFromPatched('= 1.2.4', ['1.2.0']), '1.2.4');
  });

  it('says that there is no fix when every patched version is below', () => {
    assert.equal(fixFromPatched('>=1.2.3', ['3.0.0']), null);
  });

  it('gives a range without a lowest version as it is', () => {
    assert.equal(fixFromPatched(' <1.0.0 ', ['1.2.0']), '<1.0.0');
  });
});
