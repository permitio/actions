import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { assertRefused, readReport } from '#slack-notify-test/reports/read-report';

const RULE = {
  id: 'js/demo-injection',
  name: 'js/demo-injection',
  severity: 'error',
  security_severity_level: 'high',
  description: 'Demo injection',
};
const ALERT = {
  number: 3,
  state: 'open',
  rule: RULE,
  tool: { name: 'CodeQL', version: '2.25.0' },
  most_recent_instance: {
    ref: 'refs/heads/main',
    location: { path: 'src/web.ts', start_line: 14, end_line: 14 },
  },
  html_url: 'https://github.com/octo/example/security/code-scanning/3',
};

function ruled(change: Readonly<Record<string, unknown>>): unknown {
  return [{ ...ALERT, rule: { ...RULE, ...change } }];
}

function from(tool: string | null): unknown {
  return { ...ALERT, tool: tool === null ? null : { name: tool } };
}

describe('code-scanning-alerts', () => {
  it('reads every field of an alert', () => {
    assert.deepEqual(readReport('code-scanning-alerts', [[ALERT]]), {
      findings: [
        {
          severity: 'HIGH',
          score: null,
          ids: ['js/demo-injection'],
          url: 'https://github.com/octo/example/security/code-scanning/3',
          title: 'Demo injection',
          package: '',
          installed: [],
          advice: 'reported by CodeQL',
          where: ['src/web.ts:14'],
        },
      ],
      scanned: '1 open alert',
      incomplete: '',
      notes: [],
    });
  });

  it('does not repeat an ID that is also the description', () => {
    const report = ruled({ id: 'CVE-2027-0001', description: 'CVE-2027-0001' });
    const [finding] = readReport('code-scanning-alerts', report).findings;
    assert.deepEqual(finding?.ids, ['CVE-2027-0001']);
    assert.equal(finding.title, '');
  });

  it('reads a list without alerts', () => {
    const { findings, scanned } = readReport('code-scanning-alerts', []);
    assert.deepEqual(findings, []);
    assert.equal(scanned, '0 open alerts');
  });

  const levels = [
    ['error', 'alert', 'reported by CodeQL, level error'],
    ['warning', 'notice', 'reported by CodeQL, level warning'],
    ['note', 'notice', 'reported by CodeQL, level note'],
    ['none', undefined, 'reported by CodeQL'],
    [null, undefined, 'reported by CodeQL'],
    ['secret-value', 'alert', 'reported by CodeQL, with an unknown level'],
  ] as const;
  for (const [severity, level, advice] of levels) {
    it(`takes the level ${severity} when there is no security severity`, () => {
      const report = ruled({ severity, security_severity_level: null });
      const [finding] = readReport('code-scanning-alerts', report).findings;
      assert.equal(finding?.severity, 'UNKNOWN');
      assert.equal(finding.level, level);
      assert.equal(finding.advice, advice);
    });
  }

  it('gives an alert with a security severity that is not known as one that alerts', () => {
    const report = ruled({ security_severity_level: 'secret-value' });
    const [finding] = readReport('code-scanning-alerts', report).findings;
    assert.equal(finding?.severity, 'UNKNOWN');
    assert.equal(finding.level, 'alert');
  });

  it('gives the number of alerts of tools that another part covers as a note', () => {
    const alerts = [ALERT, from('Trivy'), from(' docker scout '), from('gitleaks')];
    const { findings, scanned, notes } = readReport('code-scanning-alerts', alerts, {
      'covered-tools': ['trivy', ' Docker Scout '],
    });
    assert.deepEqual(
      findings.map(({ advice }) => advice),
      ['reported by CodeQL', 'reported by gitleaks'],
    );
    assert.equal(scanned, '4 open alerts');
    assert.deepEqual(notes, [
      '2 open alerts from trivy or Docker Scout, which another part reports',
    ]);
  });

  it('gives the note when there is no other alert', () => {
    const options = { 'covered-tools': ['trivy'] };
    const { findings, notes } = readReport('code-scanning-alerts', [from('Trivy')], options);
    assert.deepEqual(findings, []);
    assert.deepEqual(notes, ['1 open alert from trivy, which another part reports']);
  });

  it('does not mention covered tools without alerts', () => {
    const options = { 'covered-tools': ['trivy'] };
    assert.deepEqual(readReport('code-scanning-alerts', [ALERT], options).notes, []);
  });

  it('reads an alert without a tool, a rule ID or a place', () => {
    const alert = { ...ALERT, tool: null, rule: { severity: 'note' }, most_recent_instance: null };
    const [finding] = readReport('code-scanning-alerts', [alert]).findings;
    assert.equal(finding?.advice, 'reported by an unknown tool, level note');
    assert.deepEqual(finding.ids, []);
    assert.deepEqual(finding.where, []);
  });

  it('reads a place without a line', () => {
    const alert = { ...ALERT, most_recent_instance: { location: { path: 'src/web.ts' } } };
    const [finding] = readReport('code-scanning-alerts', [alert]).findings;
    assert.deepEqual(finding?.where, ['src/web.ts']);
  });

  it('refuses an answer that is an error, and an alert with another shape', () => {
    const name = 'code-scanning-alerts';
    assertRefused(name, { message: 'no analysis found' }, 'report is not a list');
    assertRefused(name, [{ ...ALERT, state: null }], 'report[0] has no state');
    assertRefused(name, [{ ...ALERT, rule: null }], 'report[0] has no rule');
    assertRefused(name, [{ ...ALERT, html_url: '' }], 'report[0].html_url is empty');
  });

  it('refuses an option that is not a list of names', () => {
    assertRefused('code-scanning-alerts', [], 'part.covered-tools is not a list', {
      'covered-tools': 'trivy',
    });
    assertRefused('code-scanning-alerts', [], 'part.covered-tools[0] is empty', {
      'covered-tools': [''],
    });
  });
});
