import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { assertRefused, readReport } from '#slack-notify-test/reports/read-report';

type Fields = Readonly<Record<string, unknown>>;

const ADVISORY = {
  id: 1_090_001,
  url: 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc',
  title: 'Pads too much',
  severity: 'moderate',
  vulnerable_versions: '<1.2.3',
  cwe: ['CWE-400'],
  cvss: { score: 5.3, vectorString: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:L' },
};
const TREE = `/work/example node_modules (5)
├── \u001B[1m@demo/leftpad\u001B[0m\u001B[2m@1.0.0\u001B[0m
├── demo-web@workspace:apps/web
├── oldpad@3.0.0
│   └── @demo/leftpad@1.1.0
│       └── @demo/leftpad@1.0.0
└── rightpad@2.0.0
`;
const HEADER = '\u001B[1mbun audit \u001B[0mv1.9.9\n';

function report(advisories: Fields, tree = ''): string {
  return `${tree}${HEADER}${JSON.stringify(advisories, null, 2)}\n`;
}

/** The finding of the advisory with `changes`. */
function find(changes: Fields, tree = TREE): Fields {
  const content = report({ '@demo/leftpad': [{ ...ADVISORY, ...changes }] }, tree);
  return { ...readReport('bun-audit', content).findings[0] };
}

describe('bun-audit', () => {
  it('reads every field, with the installed versions of bun pm ls', () => {
    assert.deepEqual(readReport('bun-audit', report({ '@demo/leftpad': [ADVISORY] }, TREE)), {
      findings: [
        {
          severity: 'MEDIUM',
          score: 5.3,
          ids: ['GHSA-aaaa-bbbb-cccc'],
          url: 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc',
          title: 'Pads too much',
          package: '@demo/leftpad',
          installed: ['1.0.0', '1.1.0'],
          fix: '1.2.3',
          advice: '',
          where: [],
        },
      ],
      scanned: '4 packages',
      incomplete: '',
      notes: [],
    });
  });

  it('gives the vulnerable versions when the installed ones are not known', () => {
    const { installed, fix, advice } = find({}, '');
    assert.deepEqual(installed, []);
    assert.equal(fix, '1.2.3');
    assert.equal(advice, 'Affected versions: <1.2.3');
  });

  it('gives every vulnerable range of an advisory with several', () => {
    const ranges = ['<0.2.1', '>=1.0.0 <1.2.3', '<0.2.1'];
    const entries = ranges.map((range) => ({ ...ADVISORY, vulnerable_versions: range }));
    const [finding, ...others] = readReport('bun-audit', report({ demo: entries })).findings;
    assert.deepEqual(others, []);
    assert.equal(finding?.fix, '0.2.1, 1.2.3');
    assert.equal(finding.advice, 'Affected versions: <0.2.1; Affected versions: >=1.0.0 <1.2.3');
  });

  it('gives only the installed versions that are vulnerable', () => {
    assert.deepEqual(find({ vulnerable_versions: '>=1.0.5 <1.2.3' })['installed'], ['1.1.0']);
  });

  it('gives the worst of what the entries of one advisory say', () => {
    const scores = [null, 5.3, 8.1, 6];
    const entries = scores.map((score) => ({ ...ADVISORY, cvss: score && { score } }));
    const [finding] = readReport('bun-audit', report({ rightpad: entries })).findings;
    assert.equal(finding?.score, 8.1);
    const unrated = [null, null].map((cvss) => ({ ...ADVISORY, cvss }));
    const [other] = readReport('bun-audit', report({ rightpad: unrated })).findings;
    assert.equal(other?.score, null);
  });

  it('says that there is no fix when every version from one on is vulnerable', () => {
    assert.equal(find({ vulnerable_versions: '>=0.0.0' })['fix'], null);
  });

  it('rates a severity that it does not know by the score', () => {
    assert.equal(find({ severity: 'none' })['severity'], 'MEDIUM');
    assert.equal(find({ severity: 'none', cvss: null })['severity'], 'UNKNOWN');
  });

  it('gives one finding for each advisory of a package', () => {
    const other = { ...ADVISORY, url: 'https://github.com/advisories/GHSA-dddd-eeee-ffff' };
    const content = report({
      '@demo/leftpad': [ADVISORY, other, { ...ADVISORY, severity: 'high' }],
      rightpad: [ADVISORY],
    });
    assert.deepEqual(
      readReport('bun-audit', content).findings.map((one) => [
        one.package,
        one.ids[0],
        one.severity,
      ]),
      [
        ['@demo/leftpad', 'GHSA-aaaa-bbbb-cccc', 'HIGH'],
        ['@demo/leftpad', 'GHSA-dddd-eeee-ffff', 'MEDIUM'],
        ['rightpad', 'GHSA-aaaa-bbbb-cccc', 'MEDIUM'],
      ],
    );
  });

  it('reads a clean report', () => {
    const clean = { findings: [], incomplete: '', notes: [] };
    assert.deepEqual(readReport('bun-audit', '{}'), { ...clean, scanned: '' });
    assert.deepEqual(readReport('bun-audit', report({}, TREE)), {
      ...clean,
      scanned: '4 packages',
    });
  });

  it('refuses what is not a whole report', () => {
    const cases: readonly (readonly [string, string])[] = [
      ['', 'report is not JSON'],
      [`${TREE}${HEADER}`, 'report is not JSON'],
      [report({}).replace('}', ''), 'report is not JSON'],
      ['[]', 'report is not an object'],
      ['{"error":"private"}', 'report has an error of the scanner'],
      ['{"private":{}}', 'report[0] is not a list'],
      ['{"private":[{}]}', 'report[0][0] has no severity'],
    ];
    for (const [content, message] of cases) {
      assertRefused('bun-audit', content, message);
    }
  });

  it('refuses an exit code that does not agree with the report', () => {
    const message = 'part.exit-code does not agree with the report';
    const found = report({ rightpad: [ADVISORY] });
    assert.equal(readReport('bun-audit', found, { 'exit-code': '1' }).findings.length, 1);
    assertRefused('bun-audit', found, message, { 'exit-code': '0' });
    assertRefused('bun-audit', '{}', message, { 'exit-code': '1' });
  });
});
