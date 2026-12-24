import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { assertRefused, readReport } from '#slack-notify-test/reports/read-report';

const FINDING = {
  severity: 'HIGH',
  level: 'notice',
  score: 7.5,
  ids: ['GHSA-aaaa-bbbb-cccc', 'CVE-2027-0001'],
  url: 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc',
  title: 'leftpad pads on the right',
  package: 'leftpad',
  installed: ['1.0.0', '1.0.1'],
  fix: '1.0.2',
  advice: 'raise the floor to >=1.0.2',
  where: ['pnpm-lock.yaml', 'lowest versions'],
};

function report(changes: Readonly<Record<string, unknown>> = {}): unknown {
  return { scanned: '3 lockfiles', incomplete: [], findings: [], ...changes };
}

function found(finding: unknown): unknown {
  return report({ findings: [finding] });
}

function changed(change: Readonly<Record<string, unknown>>): unknown {
  return found({ ...FINDING, ...change });
}

describe('findings', () => {
  it('reads every field as it is', () => {
    const notes = ['1 exception ends in 7 days'];
    assert.deepEqual(readReport('findings', report({ findings: [FINDING], notes })), {
      findings: [FINDING],
      scanned: '3 lockfiles',
      incomplete: '',
      notes,
    });
  });

  it('reads a clean report', () => {
    assert.deepEqual(readReport('findings', report()), {
      findings: [],
      scanned: '3 lockfiles',
      incomplete: '',
      notes: [],
    });
  });

  it('needs only a severity and an ID or a title', () => {
    const empty = {
      severity: 'UNKNOWN',
      score: null,
      ids: [],
      url: '',
      title: '',
      package: '',
      installed: [],
      advice: '',
      where: [],
    };
    const ids = ['CVE-2027-0001'];
    const title = 'An exception for leftpad that nothing needs';
    assert.deepEqual(readReport('findings', found({ severity: 'UNKNOWN', ids })).findings, [
      { ...empty, ids },
    ]);
    assert.deepEqual(readReport('findings', found({ severity: 'UNKNOWN', title })).findings, [
      { ...empty, title },
    ]);
  });

  it('reads the scores 0 and 10', () => {
    for (const score of [0, 10]) {
      assert.equal(readReport('findings', changed({ score })).findings[0]?.score, score);
    }
  });

  it('tells no fix yet from a fix that does not apply', () => {
    const [unfixed] = readReport('findings', found({ ...FINDING, fix: null })).findings;
    assert.equal(unfixed?.fix, null);
    const { fix: _fix, ...other } = FINDING;
    const [without] = readReport('findings', found(other)).findings;
    assert.equal(Object.hasOwn(without ?? {}, 'fix'), false);
  });

  it('joins the reasons why it is incomplete, and keeps the findings', () => {
    const incomplete = ['uv.lock was not scanned', 'the download of the database failed'];
    const result = readReport('findings', report({ incomplete, findings: [FINDING] }));
    assert.equal(result.incomplete, 'uv.lock was not scanned; the download of the database failed');
    assert.equal(result.findings.length, 1);
  });

  it('refuses a report that does not say what was scanned or whether it is whole', () => {
    assertRefused('findings', '', 'report is not JSON');
    assertRefused('findings', [], 'report is not an object');
    assertRefused('findings', report({ scanned: undefined }), 'report has no scanned');
    assertRefused('findings', report({ scanned: ' ' }), 'report.scanned is empty');
    assertRefused('findings', report({ incomplete: undefined }), 'report has no incomplete');
    assertRefused('findings', report({ incomplete: false }), 'report.incomplete is not a list');
    assertRefused('findings', report({ incomplete: [''] }), 'report.incomplete[0] is empty');
    assertRefused('findings', report({ findings: undefined }), 'report has no findings');
    assertRefused('findings', report({ complete: true }), 'report has unknown keys: complete');
  });

  it('refuses a finding with another shape, and does not show the value', () => {
    const place = 'report.findings[0]';
    const levels = 'CRITICAL, HIGH, MEDIUM, LOW, UNKNOWN';
    assertRefused(
      'findings',
      changed({ severity: 'high' }),
      `${place}.severity is not one of ${levels}`,
    );
    assertRefused('findings', changed({ severity: undefined }), `${place} has no severity`);
    assertRefused(
      'findings',
      changed({ level: 'ok' }),
      `${place}.level is not one of alert, notice`,
    );
    assertRefused('findings', changed({ score: '7.5' }), `${place}.score is not a number`);
    assertRefused('findings', changed({ score: 11 }), `${place}.score is not from 0 to 10`);
    assertRefused('findings', changed({ score: -1 }), `${place}.score is not from 0 to 10`);
    assertRefused('findings', changed({ ids: 'CVE-1' }), `${place}.ids is not a list`);
    assertRefused('findings', changed({ ids: [''] }), `${place}.ids[0] is empty`);
    assertRefused('findings', changed({ fix: '' }), `${place}.fix is empty`);
    assertRefused('findings', changed({ where: [1] }), `${place}.where[0] is not text`);
    assertRefused('findings', changed({ fixed: '1' }), `${place} has unknown keys: fixed`);
    assertRefused(
      'findings',
      changed({ ids: [], title: ' ' }),
      `${place} has neither ids nor a title`,
    );
  });
});
