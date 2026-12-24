import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { finding, merge, mergeOne } from '#slack-notify-test/invented';
import type { Finding } from '#slack-notify/finding';
import {
  countsText,
  findingLine,
  foundText,
  packageLines,
  severityText,
} from '#slack-notify/finding-text';
import { type Merged, mergeFindings } from '#slack-notify/findings';

function lineOf(...findings: readonly Finding[]): string {
  return findingLine(mergeOne(...findings));
}

function idOf(id: string): string {
  return lineOf(finding({ ids: [id] })).split(' ')[2] ?? '';
}

function lines(findings: readonly Merged[]): readonly string[] {
  return findings.map((merged) => findingLine(merged));
}

function linesByPackage(...findings: readonly Finding[]): readonly string[] {
  return packageLines(merge(...findings));
}

function advised(id: string, advice: string): Finding {
  return finding({ ids: [id], advice });
}

const LONG = 'x'.repeat(300);

describe('findingLine', () => {
  it('says what it is, where it is and what to do', () => {
    const merged = mergeFindings([
      {
        finding: finding({
          severity: 'CRITICAL',
          score: 9,
          url: 'https://example.com/CVE-2099-0001',
          title: 'Overflow in a parser',
          advice: 'update it in demo.lock',
          report: 'web',
          where: ['demo.lock'],
        }),
        source: 'Trivy',
        public: false,
      },
      { finding: finding({ installed: ['1.0.0', '1.2.0'] }), source: 'Audit', public: false },
    ]);
    assert.deepEqual(lines(merged), [
      '• *CRITICAL 9.0* <https://example.com/CVE-2099-0001|CVE-2099-0001> `demo-lib` 1.0.0, 1.2.0' +
        ' — fix: 1.0.1 — Overflow in a parser — update it in demo.lock' +
        ' — _Trivy (web): demo.lock; Audit_',
    ]);
  });

  it('is without italics when a place would end them', () => {
    assert.match(lineOf(finding({ where: ['my_file.lock'] })), / — Demo: my_file\.lock$/u);
  });

  it('says that only development needs it, unless a report has it in what runs', () => {
    const text = ' — only a development dependency — ';
    const dev = finding({ development: true });
    const unknown = finding({ advice: 'update it in demo.lock' });
    assert.ok(lineOf(dev).includes(text));
    assert.ok(lineOf(unknown, dev).includes(` — update it in demo.lock${text}`));
    assert.ok(!lineOf(unknown).includes(text));
    assert.ok(!lineOf(dev, finding({ development: false })).includes(text));
  });

  it('says that there is no fix yet, and nothing when a fix does not apply', () => {
    assert.match(lineOf(finding({ fix: null })), / — no fix yet — /u);
    const { fix: _, ...withoutFix } = finding();
    assert.doesNotMatch(lineOf(withoutFix), /fix/u);
  });

  it('links a known ID when no report gives a URL', () => {
    const advisory = 'GHSA-abcd-1234-wxyz';
    assert.equal(
      idOf('CVE-2099-0001'),
      '<https://nvd.nist.gov/vuln/detail/CVE-2099-0001|CVE-2099-0001>',
    );
    assert.equal(idOf(advisory), `<https://github.com/advisories/${advisory}|${advisory}>`);
    for (const id of ['PYSEC-2099-1', 'CVE-2099-1/../x', 'GHSA-abcd-1234-wxyz-1', 'x-CVE-2099-1']) {
      assert.equal(idOf(id), id);
    }
  });

  it('shows a finding without an ID by its title', () => {
    const { fix: _, ...withoutFix } = finding({ ids: [], package: '', title: 'A broken list' });
    const url = 'https://example.com/1';
    assert.equal(lineOf(withoutFix), '• *HIGH* A broken list — _Demo_');
    assert.equal(
      lineOf({ ...withoutFix, url }),
      '• *HIGH* <https://example.com/1|A broken list> — _Demo_',
    );
  });

  it('shows some of many packages, versions, reports, places and sources', () => {
    const many = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const line = lineOf(
      ...many.map((name) => finding({ package: name, installed: many, where: many, report: name })),
    );
    const versions = 'a, b, c +5 more';
    assert.ok(line.includes(`\`a\` ${versions}, \`b\` ${versions}, \`c\` ${versions} +5 more — `));
    assert.ok(line.endsWith('_Demo (a, b, c, d, e, f +2 more): a, b, c +5 more_'));
    const sources = many.map((source) => ({ finding: finding(), source, public: false }));
    const [merged] = lines(mergeFindings(sources));
    assert.match(merged ?? '', / — _a; b; c; d \+4 more_$/u);
  });

  it('shows all of three', () => {
    const line = lineOf(finding({ installed: ['1', '2', '3'], where: ['a', 'b', 'c'] }));
    assert.match(line, /`demo-lib` 1, 2, 3 — .* — _Demo: a, b, c_$/u);
  });

  it('cuts long texts and keeps hostile ones inert', () => {
    const hostile = '<!channel> *b* `c` <https://evil.example|x>\n@here';
    const line = lineOf(
      finding({
        ids: [hostile],
        url: 'http://not-https.example',
        title: LONG,
        package: hostile,
        installed: [hostile],
        fix: hostile,
        advice: LONG,
        where: [hostile],
        report: hostile,
      }),
    );
    assert.doesNotMatch(line, /<|\n|@here|@channel/u);
    assert.ok(line.includes(`${'x'.repeat(120)}… — ${'x'.repeat(160)}…`));
  });
});

describe('severityText', () => {
  it('says what to do with a finding that nobody rated when its level is decided', () => {
    const unrated = finding({ severity: 'UNKNOWN' });
    assert.equal(severityText(mergeOne(unrated)), 'UNKNOWN');
    assert.equal(severityText(mergeOne({ ...unrated, level: 'alert' })), 'TO FIX');
    assert.equal(severityText(mergeOne({ ...unrated, level: 'notice' })), 'TO REVIEW');
    const rated = mergeOne(finding({ severity: 'LOW', level: 'alert' }));
    assert.equal(severityText(rated), 'LOW');
  });
});

describe('countsText and foundText', () => {
  it('counts by severity, worst first', () => {
    const { fix: _, ...withoutFix } = finding({ ids: ['6'], severity: 'UNKNOWN', package: 'f' });
    const findings = merge(
      finding({ ids: ['1'], severity: 'LOW', package: 'a' }),
      finding({ ids: ['2'], severity: 'CRITICAL', package: 'b', fix: null }),
      finding({ ids: ['3'], severity: 'LOW', package: 'c' }),
      finding({ ids: ['4'], severity: 'UNKNOWN', package: 'd', level: 'alert' }),
      finding({ ids: ['5'], severity: 'UNKNOWN', package: 'e', level: 'notice' }),
      withoutFix,
    );
    const counts = '1 critical, 2 low, 1 to fix, 1 to review, 1 not rated';
    assert.equal(countsText(findings), counts);
    assert.equal(foundText(findings), `${counts}: 4 with a fix, 1 with no fix yet.`);
    assert.equal(foundText(merge(withoutFix)), '1 not rated.');
    assert.equal(foundText([]), '');
  });
});

describe('packageLines', () => {
  it('gives the release and not its candidate as the fix of all', () => {
    const [line = ''] = linesByPackage(
      finding({ ids: ['CVE-2099-1'], fix: '2.0.0' }),
      finding({ ids: ['CVE-2099-2'], fix: '2.0.0-rc.1' }),
    );
    assert.match(line, / — fix: 2\.0\.0 — /u);
  });

  it('gives the highest build of a distribution as the fix of all', () => {
    const [line = ''] = linesByPackage(
      finding({ ids: ['CVE-2099-1'], fix: '2.36-9+deb12u10' }),
      finding({ ids: ['CVE-2099-2'], fix: '2.36-9+deb12u4' }),
    );
    assert.match(line, / — fix: 2\.36-9\+deb12u10 — /u);
  });

  it('has a line for each package, in the order of the findings', () => {
    const [first = '', second, ...others] = linesByPackage(
      finding({ ids: ['A-1'], score: 7.5, fix: '1.9.0', title: 'One' }),
      finding({ ids: ['B-1'], package: 'other', fix: null }),
      finding({ ids: ['A-2'], severity: 'CRITICAL', score: 9.1, fix: '1.10.0', title: 'Two' }),
      finding({ ids: ['A-3'], package: 'Demo-Lib', severity: 'LOW', fix: null }),
    );
    assert.equal(
      first,
      '• *CRITICAL 9.1* `demo-lib` 1.0.0 — 3 findings: A-1, A-2, A-3 — fix: 1.10.0 — ' +
        '1 with no fix yet — _Demo_',
    );
    assert.equal(second, lineOf(finding({ ids: ['B-1'], package: 'other', fix: null })));
    assert.deepEqual(others, []);
  });

  it('gives a line to each package of one problem, with its own versions', () => {
    const all = ['libcrypto', 'libssl'].map((name) => finding({ package: name, fix: '3.5' }));
    const [crypto = '', ssl = ''] = linesByPackage(...all);
    assert.match(crypto, /`libcrypto` 1\.0\.0 — fix: 3\.5/u);
    assert.match(ssl, /`libssl` 1\.0\.0 — fix: 3\.5/u);
  });

  it('does not join findings that are not about a package', () => {
    const places = ['a.yml', 'b.yml'].map((where) => finding({ package: '', where: [where] }));
    assert.equal(linesByPackage(...places).length, 2);
  });

  it('says which version fixes all, and every version when several are installed', () => {
    const fixOf = (installed: readonly string[], ...fixes: readonly (string | null)[]): string => {
      const all = fixes.map((fix, index) => finding({ ids: [`A-${index}`], installed, fix }));
      return linesByPackage(...all)[0]?.split(' — ')[2] ?? '';
    };
    assert.equal(fixOf(['1.0'], '1.26.19, 2.2.2', '1.26.20'), 'fix: 2.2.2');
    assert.equal(fixOf(['1.0'], '1.26.19, 2.2.2', '1.26.19, 2.2.2'), 'fix: 1.26.19, 2.2.2');
    assert.equal(
      fixOf(['1', '2'], '1.1', '2.1', '3.1', '4.1', '5.1'),
      'fix: 1.1, 2.1, 3.1 +2 more',
    );
    assert.equal(fixOf(['1.0', '2.0'], '1.9', '2.9'), 'fix: 1.9, 2.9');
    assert.equal(fixOf(['1.0'], null, null), 'no fix yet');
    const { fix: _, ...unknown } = finding({ ids: ['A-1'] });
    const second = { ...unknown, ids: ['A-2'] };
    assert.match(linesByPackage(unknown, second)[0] ?? '', /A-1, A-2 — _Demo_$/u);
    assert.match(linesByPackage(unknown, { ...second, fix: null })[0] ?? '', / — no fix yet — /u);
  });

  it('says that only development needs a package when no finding of it says else', () => {
    const [one, two] = ['A-1', 'A-2'].map((id) => finding({ ids: [id], development: true }));
    assert.ok(one !== undefined && two !== undefined);
    const text = ' — only a development dependency — ';
    assert.ok(linesByPackage(one, two)[0]?.includes(text));
    assert.ok(!linesByPackage(one, { ...two, development: false })[0]?.includes(text));
  });

  it('has each advice once and escapes and cuts what a report says', () => {
    const text = linesByPackage(
      advised('<!here>', '<a>'),
      advised('A-2', '<a>'),
      advised('A-3', LONG),
    );
    assert.match(text[0] ?? '', /: &lt;!here&gt;, A-2, A-3 — .* — &lt;a&gt;; x{155}…/u);
    const four = linesByPackage(...['1', '2', '3', '4'].map((id) => advised(id, '')));
    assert.match(four[0] ?? '', /4 findings: 1, 2, 3 \+1 more/u);
  });
});
