import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { assertRefused, readReport } from '#slack-notify-test/reports/read-report';

type Fields = Readonly<Record<string, unknown>>;

const VULNERABILITY = {
  id: 'PYSEC-2027-1',
  fix_versions: ['2.0.1', '0.9.9', '1.2.3'],
  aliases: ['GHSA-aaaa-bbbb-cccc', 'CVE-2027-0001'],
  description: '### Impact\nPads too much.\nMore about it.',
};
const CLEAN = { name: 'rightpad', version: '2.0.0', vulns: [] };
const SKIPPED = { name: 'private-demo', skip_reason: 'Dependency not found on PyPI' };

function report(...dependencies: readonly Fields[]): Fields {
  return { dependencies, fixes: [] };
}

/** leftpad with a vulnerability that has `changes`. */
function vulnerable(changes: Fields = {}, version = '1.0.0'): Fields {
  return { name: 'leftpad', version, vulns: [{ ...VULNERABILITY, ...changes }] };
}

function find(changes: Fields): Fields {
  const content = report(vulnerable(changes));
  return { ...readReport('pip-audit', content).findings[0] };
}

describe('pip-audit', () => {
  it('reads every field of a vulnerability', () => {
    const content = report(vulnerable(), CLEAN);
    assert.deepEqual(readReport('pip-audit', content), {
      findings: [
        {
          severity: 'UNKNOWN',
          score: null,
          ids: ['PYSEC-2027-1', 'CVE-2027-0001', 'GHSA-aaaa-bbbb-cccc'],
          url: 'https://osv.dev/vulnerability/PYSEC-2027-1',
          title: 'Pads too much.',
          package: 'leftpad',
          installed: ['1.0.0'],
          fix: '1.2.3, 2.0.1',
          advice: '',
          where: [],
        },
      ],
      scanned: '2 packages',
      incomplete: '',
      notes: [],
    });
  });

  it('reads a clean report', () => {
    assert.deepEqual(readReport('pip-audit', report(CLEAN)), {
      findings: [],
      scanned: '1 package',
      incomplete: '',
      notes: [],
    });
  });

  it('reads a vulnerability without the optional fields', () => {
    const { ids, title } = find({ aliases: undefined, description: undefined });
    assert.deepEqual(ids, ['PYSEC-2027-1']);
    assert.equal(title, '');
  });

  it('says that there is no fix yet', () => {
    assert.equal(find({ fix_versions: [] })['fix'], null);
    assert.equal(find({ fix_versions: ['1.0.0'] })['fix'], null);
    assert.equal('fix' in find({ fix_versions: undefined }), false);
  });

  it('gives one finding for an advisory of several versions of a package', () => {
    const { findings } = readReport('pip-audit', report(vulnerable(), vulnerable({}, '2.0.0')));
    assert.equal(findings.length, 1);
    assert.deepEqual(findings[0]?.installed, ['1.0.0', '2.0.0']);
  });

  it('says how many packages were skipped, without a name of them', () => {
    const { incomplete, scanned } = readReport('pip-audit', report(CLEAN, SKIPPED));
    assert.equal(incomplete, 'pip-audit skipped 1 package');
    assert.equal(scanned, '1 package');
    assert.equal(
      readReport('pip-audit', report(SKIPPED, SKIPPED)).incomplete,
      'pip-audit skipped 2 packages',
    );
  });

  it('refuses what is not a whole report', () => {
    const cases: readonly (readonly [unknown, string])[] = [
      ['', 'report is not JSON'],
      [[CLEAN], 'report is not an object'],
      [{ error: 'private' }, 'report has an error of the scanner'],
      [{ fixes: [] }, 'report has no dependencies'],
      [report(), 'report.dependencies is empty, so nothing was scanned'],
      [report({ ...CLEAN, name: '' }), 'report.dependencies[0].name is empty'],
      [report({ ...CLEAN, version: null }), 'report.dependencies[0] has no version'],
      [report({ ...CLEAN, version: '' }), 'report.dependencies[0].version is empty'],
      [report(CLEAN, { ...CLEAN, vulns: null }), 'report.dependencies[1] has no vulns'],
      [report(vulnerable({ id: '' })), 'report.dependencies[0].vulns[0].id is empty'],
      [
        report(vulnerable({ fix_versions: [3] })),
        'report.dependencies[0].vulns[0].fix_versions[0] is not text',
      ],
      [
        report(vulnerable({ aliases: [''] })),
        'report.dependencies[0].vulns[0].aliases[0] is empty',
      ],
    ];
    for (const [content, message] of cases) {
      assertRefused('pip-audit', content, message);
    }
  });

  it('refuses an exit code that does not agree with the report', () => {
    const message = 'part.exit-code does not agree with the report';
    const found = report(vulnerable());
    assert.equal(readReport('pip-audit', found, { 'exit-code': '1' }).findings.length, 1);
    assertRefused('pip-audit', found, message, { 'exit-code': '0' });
    assertRefused('pip-audit', report(CLEAN), message, { 'exit-code': '1' });
  });
});
