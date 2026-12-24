import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { assertRefused, readReport } from '#slack-notify-test/reports/read-report';

function location(kind: string, key: unknown, row: number, column = 6): unknown {
  return {
    symbolic: { key, annotation: 'here', route: { route: [] }, kind },
    concrete: { location: { start_point: { row, column } }, feature: 'uses: octo/example@v1' },
  };
}

const LOCAL = { Local: { prefix: '.', verbatim_path: './.github/workflows/web.yml' } };
const FINDING = {
  ident: 'unpinned-uses',
  desc: 'unpinned action reference',
  url: 'https://docs.zizmor.sh/audits/#unpinned-uses',
  determinations: { confidence: 'High', severity: 'High', persona: 'Regular' },
  locations: [location('Related', LOCAL, 3), location('Primary', LOCAL, 11)],
  ignored: false,
  fixes: [],
};

function rated(severity: string, confidence = 'Low'): unknown {
  return [{ ...FINDING, determinations: { severity, confidence } }];
}

describe('zizmor', () => {
  it('reads every field of a finding, at its primary place', () => {
    assert.deepEqual(readReport('zizmor', [FINDING]), {
      findings: [
        {
          severity: 'HIGH',
          score: null,
          ids: ['unpinned-uses'],
          url: 'https://docs.zizmor.sh/audits/#unpinned-uses',
          title: 'unpinned action reference',
          package: '',
          installed: [],
          advice: 'high confidence',
          where: ['./.github/workflows/web.yml:12:7'],
        },
      ],
      scanned: '',
      incomplete: '',
      notes: [],
    });
  });

  it('tells two findings on one line apart', () => {
    const report = [20, 55].map((column) => ({
      ...FINDING,
      locations: [location('Primary', LOCAL, 11, column)],
    }));
    const { findings } = readReport('zizmor', report);
    assert.deepEqual(
      findings.map(({ where }) => where),
      [['./.github/workflows/web.yml:12:21'], ['./.github/workflows/web.yml:12:56']],
    );
  });

  it('reads a clean report', () => {
    assert.deepEqual(readReport('zizmor', []), {
      findings: [],
      scanned: '',
      incomplete: '',
      notes: [],
    });
  });

  const severities = {
    High: ['HIGH', 'low confidence'],
    Medium: ['MEDIUM', 'low confidence'],
    Low: ['LOW', 'low confidence'],
    Informational: ['LOW', 'informational, low confidence'],
    Unknown: ['UNKNOWN', 'low confidence'],
  } as const;
  for (const [severity, [expected, advice]] of Object.entries(severities)) {
    it(`reads the severity ${severity}`, () => {
      const [finding] = readReport('zizmor', rated(severity)).findings;
      assert.equal(finding?.severity, expected);
      assert.equal(finding.advice, advice);
    });
  }

  const places = {
    'a path of an older zizmor': [{ Local: { given_path: 'action.yml' } }, ['action.yml:1:7']],
    'a file on GitHub': [{ Remote: { slug: {}, path: 'action.yml' } }, ['action.yml:1:7']],
    'no file': [{ Stdin: {} }, []],
  } as const;
  for (const [name, [key, where]] of Object.entries(places)) {
    it(`reads the place of ${name}`, () => {
      const report = [{ ...FINDING, locations: [location('Primary', key, 0)] }];
      assert.deepEqual(readReport('zizmor', report).findings[0]?.where, where);
    });
  }

  it('reads a place without a line', () => {
    const symbolic = { kind: 'Primary', key: LOCAL };
    const report = [{ ...FINDING, locations: [{ symbolic, concrete: null }] }];
    const [finding] = readReport('zizmor', report).findings;
    assert.deepEqual(finding?.where, ['./.github/workflows/web.yml']);
  });

  it('reads a finding without a place', () => {
    const report = [{ ...FINDING, locations: [] }];
    assert.deepEqual(readReport('zizmor', report).findings[0]?.where, []);
  });

  it('leaves out what a comment in the workflow ignores', () => {
    const report = [{ ...FINDING, ignored: true }];
    assert.deepEqual(readReport('zizmor', report).findings, []);
  });

  it('refuses what is not a list of findings', () => {
    const place = 'report[0].determinations';
    assertRefused('zizmor', 'fatal: no audit was performed', 'report is not JSON');
    assertRefused('zizmor', {}, 'report is not a list');
    assertRefused('zizmor', [{}], 'report[0] has no determinations');
    assertRefused('zizmor', [{ ...FINDING, ident: '' }], 'report[0].ident is empty');
    assertRefused(
      'zizmor',
      rated('Severe'),
      `${place}.severity is not one of High, Medium, Low, Informational, Unknown`,
    );
    assertRefused(
      'zizmor',
      rated('High', 'Sure'),
      `${place}.confidence is not one of High, Medium, Low, Unknown`,
    );
  });
});
