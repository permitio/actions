import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { assertRefused, readReport } from '#slack-notify-test/reports/read-report';

type Fields = Readonly<Record<string, unknown>>;

const ADVISORY = {
  path: '/work/advisories/gems/leftpad/CVE-2027-0001.yml',
  id: 'CVE-2027-0001',
  url: 'https://example.com/advisory',
  title: 'Pads too much',
  description: 'Pads.',
  cvss_v2: null,
  cvss_v3: 7.5,
  cve: '2027-0001',
  osvdb: null,
  ghsa: 'aaaa-bbbb-cccc',
  criticality: 'high',
  patched_versions: ['~> 1.2.3', '>= 2.0.1'],
  unaffected_versions: [],
};
const GEM = { name: 'leftpad', version: '1.0.0' };
const INSECURE = { type: 'insecure_source', source: 'http://user:private@example.com/' };

function unpatched(changes: Fields = {}, gem: Fields = GEM): Fields {
  return { type: 'unpatched_gem', gem, advisory: { ...ADVISORY, ...changes } };
}

function report(...results: readonly Fields[]): Fields {
  return { version: '0.9.9', created_at: '2027-01-10 06:00:00 +0000', results };
}

function find(changes: Fields): Fields {
  const content = report(unpatched(changes));
  return { ...readReport('bundler-audit', content).findings[0] };
}

describe('bundler-audit', () => {
  it('reads every field of an advisory', () => {
    const content = report(unpatched());
    assert.deepEqual(readReport('bundler-audit', content), {
      findings: [
        {
          severity: 'HIGH',
          score: 7.5,
          ids: ['CVE-2027-0001', 'GHSA-aaaa-bbbb-cccc'],
          url: 'https://example.com/advisory',
          title: 'Pads too much',
          package: 'leftpad',
          installed: ['1.0.0'],
          fix: '1.2.3',
          advice: '',
          where: [],
        },
      ],
      scanned: '',
      incomplete: '',
      notes: [],
    });
  });

  it('reads a clean report', () => {
    assert.deepEqual(readReport('bundler-audit', report()), {
      findings: [],
      scanned: '',
      incomplete: '',
      notes: [],
    });
  });

  it('reads an advisory without the optional fields', () => {
    const optional = { cve: null, ghsa: null, url: null, title: null };
    const { ids, url, title } = find({ ...optional, id: 'OSVDB-1' });
    assert.deepEqual(ids, ['OSVDB-1']);
    assert.equal(url, '');
    assert.equal(title, '');
  });

  it('reads each severity, and the newest score', () => {
    const words = ['critical', 'high', 'medium', 'low', 'none', 'unknown', null];
    assert.deepEqual(
      words.map((criticality) => find({ criticality })['severity']),
      ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'LOW', 'UNKNOWN', 'UNKNOWN'],
    );
    assert.equal(find({ cvss_v4: 8.7 })['score'], 8.7);
    assert.equal(find({ cvss_v3: null, cvss_v2: 5 })['score'], 5);
    assert.equal(find({ cvss_v3: null })['score'], null);
  });

  it('says that there is no fix yet', () => {
    assert.equal(find({ patched_versions: [] })['fix'], null);
    assert.equal('fix' in find({ patched_versions: null }), false);
  });

  it('gives one finding for an advisory of several platforms of a gem', () => {
    const { findings } = readReport('bundler-audit', report(unpatched(), unpatched()));
    assert.equal(findings.length, 1);
  });

  it('gives a source without https as a finding, without its URL', () => {
    // The second one is a report that a workflow took the URL out of before it uploaded it.
    const content = report(INSECURE, { type: 'insecure_source' });
    const { findings } = readReport('bundler-audit', content);
    assert.deepEqual(findings, [
      {
        severity: 'HIGH',
        score: null,
        ids: ['insecure_source'],
        url: '',
        title: 'A source of gems does not use https',
        package: '',
        installed: [],
        advice: '',
        where: ['Gemfile.lock'],
      },
    ]);
  });

  it('refuses what is not a whole report', () => {
    const cases: readonly (readonly [unknown, string])[] = [
      ['', 'report is not JSON'],
      [{ ...report(), error: 'private' }, 'report has an error of the scanner'],
      [{ ...report(), version: '' }, 'report.version is empty'],
      [{ ...report(), created_at: undefined }, 'report has no created_at'],
      [{ ...report(), created_at: '' }, 'report.created_at is empty'],
      [{ ...report(), results: undefined }, 'report has no results'],
      [
        report({ type: 'private' }),
        'report.results[0].type is not one of unpatched_gem, insecure_source',
      ],
      [report({ type: 'unpatched_gem', gem: GEM }), 'report.results[0] has no advisory'],
      [report(unpatched({}, { name: '' })), 'report.results[0].gem.name is empty'],
      [report(unpatched({}, { ...GEM, version: '' })), 'report.results[0].gem.version is empty'],
      [report(unpatched({ id: null })), 'report.results[0].advisory has no id'],
      [report(unpatched({ id: '' })), 'report.results[0].advisory.id is empty'],
      [report(unpatched({ cve: '' })), 'report.results[0].advisory.cve is empty'],
      [report(unpatched({ ghsa: '' })), 'report.results[0].advisory.ghsa is empty'],
      [
        report(unpatched({ criticality: 'private' })),
        'report.results[0].advisory.criticality is not one of ' +
          'critical, high, medium, low, none, unknown',
      ],
      [
        report(unpatched({ patched_versions: [''] })),
        'report.results[0].advisory.patched_versions[0] is empty',
      ],
    ];
    for (const [content, message] of cases) {
      assertRefused('bundler-audit', content, message);
    }
  });

  it('refuses an exit code that does not agree with the report', () => {
    const message = 'part.exit-code does not agree with the report';
    const found = report(INSECURE);
    assert.equal(readReport('bundler-audit', found, { 'exit-code': '1' }).findings.length, 1);
    assertRefused('bundler-audit', found, message, { 'exit-code': '0' });
    assertRefused('bundler-audit', report(), message, { 'exit-code': '1' });
  });
});
