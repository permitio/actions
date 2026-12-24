import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { finding, merge, mergeOne } from '#slack-notify-test/invented';
import type { Finding, Severity } from '#slack-notify/finding';
import { byUrgency, judge, type Rules } from '#slack-notify/findings';

describe('mergeFindings', () => {
  it('joins findings of one package that share an ID or an alias, whatever the case', () => {
    const merged = mergeOne(
      finding({ ids: ['CVE-2099-1'], severity: 'MEDIUM', score: 5, installed: ['1.0'] }),
      finding({ ids: ['GHSA-aaaa', 'cve-2099-1'], severity: 'HIGH', score: 7.5 }),
      finding({ ids: ['ghsa-AAAA'], package: 'Demo-Lib', severity: 'UNKNOWN', score: null }),
    );
    assert.equal(merged.severity, 'HIGH');
    assert.equal(merged.score, 7.5);
    assert.deepEqual(merged.ids, ['CVE-2099-1', 'cve-2099-1', 'GHSA-aaaa', 'ghsa-AAAA']);
    assert.deepEqual(merged.packages.get('demo-lib'), ['1.0', '1.0.0']);
  });

  it('sorts the installed versions of a package, the lowest first', () => {
    const merged = mergeOne(
      finding({ installed: ['1.10.0', '1.9.0'] }),
      finding({ installed: ['1.2.0', '1.9.0'] }),
    );
    assert.deepEqual(merged.packages.get('demo-lib'), ['1.2.0', '1.9.0', '1.10.0']);
  });

  it('joins two findings that only a third connects', () => {
    const first = finding({ ids: ['A-1'], fix: '1' });
    const second = finding({ ids: ['B-1'], fix: '2' });
    assert.equal(merge(first, second).length, 2);
    assert.equal(merge(first, second, finding({ ids: ['A-1', 'B-1'], fix: '3' })).length, 1);
  });

  it('joins the packages that one fix updates, and no others', () => {
    const crypto = finding({ package: 'libcrypto', fix: '3.5.8' });
    const ssl = finding({ package: 'libssl', fix: '>= 3.5.8' });
    const other = finding({ package: 'demo-lib', fix: '9.0.0' });
    assert.deepEqual([...mergeOne(crypto, ssl).packages.keys()], ['libcrypto', 'libssl']);
    assert.equal(merge(crypto, other).length, 2);
    const unfixed = finding({ package: 'a', fix: null });
    assert.equal(merge(unfixed, finding({ package: 'b' })).length, 2);
    assert.equal(merge(unfixed, finding({ package: 'b', fix: null })).length, 1);
    const { fix: _, ...unknown } = finding({ package: 'a' });
    assert.equal(merge(unknown, { ...unknown, package: 'b' }).length, 2);
  });

  it('has the highest score of those with the worst severity', () => {
    const high = finding({ severity: 'HIGH', score: null });
    const medium = finding({ severity: 'MEDIUM', score: 9 });
    assert.equal(mergeOne(high, medium).score, null);
    assert.equal(mergeOne(high, medium, finding({ score: 7 }), finding({ score: 8 })).score, 8);
  });

  it('names a CVE first, then a GHSA, then the others as they are reported', () => {
    const ids = ['PYSEC-2', 'PYSEC-1', 'GHSA-aaaa', 'cve-2099-1', 'CVE-2099-2'];
    const expected = ['cve-2099-1', 'CVE-2099-2', 'GHSA-aaaa', 'PYSEC-2', 'PYSEC-1'];
    assert.deepEqual(mergeOne(finding({ ids })).ids, expected);
  });

  it('keeps findings without a package apart, unless they are equal', () => {
    const one = finding({ package: '', ids: ['unpinned'], where: ['a.yml'] });
    assert.equal(merge(one, { ...one, where: ['b.yml'] }).length, 2);
    assert.equal(merge(one, { ...one, url: 'https://example.com/2' }).length, 2);
    assert.equal(merge(one, { ...one }).length, 1);
  });

  it('keeps findings without an ID apart by package and title', () => {
    const one = finding({ ids: [], title: 'yanked' });
    assert.equal(merge(one, { ...one, package: 'other' }).length, 2);
    assert.equal(merge(one, { ...one, title: 'unmaintained' }).length, 2);
    assert.equal(merge(one, { ...one, where: ['b.lock'] }).length, 1);
  });

  it('takes the fix that a report knows, and each version once', () => {
    assert.equal(mergeOne(finding({ fix: null }), finding({ fix: '1.0.1' })).fix, '1.0.1');
    assert.equal(mergeOne(finding({ fix: '1.0.1' }), finding({ fix: '>=1.0.1' })).fix, '1.0.1');
    assert.equal(
      mergeOne(finding({ fix: '1.0.1' }), finding({ fix: '2.0.0' })).fix,
      '1.0.1, 2.0.0',
    );
    assert.equal(mergeOne(finding({ fix: null }), finding({ fix: null })).fix, null);
    const { fix: _, ...withoutFix } = finding();
    assert.equal(mergeOne(withoutFix).fix, undefined);
    assert.equal(mergeOne(withoutFix, finding({ fix: null })).fix, null);
  });

  it('takes the first title, URL and advice that is there', () => {
    const merged = mergeOne(
      finding(),
      finding({ title: 'A title', url: 'https://example.com/1', advice: 'Do it' }),
      finding({ title: 'Another', url: 'https://example.com/2', advice: 'Do that' }),
    );
    assert.deepEqual(
      [merged.title, merged.url, merged.advice],
      ['A title', 'https://example.com/1', 'Do it'],
    );
  });
});

describe('byUrgency', () => {
  it('sorts worst first, then by score, then what has a fix, then by package', () => {
    const sorted = merge(
      finding({ ids: ['1'], severity: 'UNKNOWN', package: 'g' }),
      finding({ ids: ['2'], severity: 'HIGH', package: 'f', fix: '1' }),
      finding({ ids: ['3'], severity: 'HIGH', package: 'e', fix: '1' }),
      finding({ ids: ['4'], severity: 'HIGH', package: 'd', fix: null }),
      finding({ ids: ['5'], severity: 'HIGH', package: 'c', fix: null, score: 8 }),
      finding({ ids: ['6'], severity: 'LOW', package: 'b', score: 9 }),
      finding({ ids: ['7'], severity: 'CRITICAL', package: 'a', fix: null }),
    ).toSorted(byUrgency);
    assert.equal(sorted.flatMap(({ packages }) => [...packages.keys()]).join(''), 'acefdbg');
  });

  it('puts what the code calls before what it does not, also when only one report says so', () => {
    const sorted = merge(
      finding({ ids: ['1'], package: 'a', called: false }),
      finding({ ids: ['2'], package: 'b', fix: null }),
      finding({ ids: ['2'], package: 'b', fix: null, called: true }),
      finding({ ids: ['3'], package: 'c', severity: 'CRITICAL', called: false }),
    ).toSorted(byUrgency);
    assert.equal(sorted.flatMap(({ packages }) => [...packages.keys()]).join(''), 'cba');
  });
});

const RULES: Rules = {
  alertFromWithoutFix: 'HIGH',
  noticeFrom: 'LOW',
  accepted: 'notice',
};

/** The verdicts for CRITICAL, HIGH, MEDIUM, LOW and UNKNOWN. */
function verdicts(rules: Rules, given: Partial<Finding> = {}): readonly string[] {
  const severities: readonly Severity[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'UNKNOWN'];
  return severities.map((severity) => judge(mergeOne(finding({ ...given, severity })), rules));
}

describe('judge', () => {
  it('alerts from HIGH, and what nobody rated is a notice', () => {
    assert.deepEqual(verdicts(RULES), ['alert', 'alert', 'notice', 'notice', 'notice']);
  });

  it('can ask for a worse severity when there is no fix', () => {
    const rules: Rules = { ...RULES, alertFromWithoutFix: 'CRITICAL' };
    const expected = ['alert', 'notice', 'notice', 'notice', 'notice'];
    assert.deepEqual(verdicts(rules, { fix: null }), expected);
    assert.deepEqual(verdicts(rules)[1], 'alert');
  });

  it('can only count what is less severe, but never what nobody rated', () => {
    const rules: Rules = { ...RULES, noticeFrom: 'HIGH' };
    assert.deepEqual(verdicts(rules), ['alert', 'alert', 'counted', 'counted', 'notice']);
  });

  it('follows the level that a scanner decided', () => {
    assert.ok(verdicts(RULES, { level: 'alert' }).every((verdict) => verdict === 'alert'));
    assert.ok(verdicts(RULES, { level: 'notice' }).every((verdict) => verdict === 'notice'));
  });

  it('alerts when another scanner did not decide and rates it as severe', () => {
    const decided = finding({ level: 'notice', severity: 'CRITICAL' });
    const second = [
      finding({ severity: 'HIGH' }),
      finding({ severity: 'UNKNOWN' }),
      finding({ level: 'alert' }),
    ];
    assert.deepEqual(
      second.map((other) => judge(mergeOne(decided, other), RULES)),
      ['alert', 'notice', 'alert'],
    );
  });
});
