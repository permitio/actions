import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { assertRefused, readReport } from '#slack-notify-test/reports/read-report';

const CLEAN = { errors: 0, warnings: 0, notes: 0, helps: 0 };
const VULNERABILITY = {
  severity: 'error',
  code: 'vulnerability',
  message: 'Pads on the right',
  labels: [{ message: 'security vulnerability detected', span: 'leftpad 1.0.0', line: 3 }],
  notes: [
    'ID: RUSTSEC-2027-0001',
    'Advisory: https://rustsec.org/advisories/RUSTSEC-2027-0001',
    'Solution: Upgrade to >=1.0.1 (try `cargo update -p leftpad`)',
  ],
  graphs: [{ Krate: { name: 'leftpad', version: '1.0.0' }, parents: [] }],
  advisory: {
    id: 'RUSTSEC-2027-0001',
    title: 'Pads on the right',
    aliases: ['CVE-2027-0001'],
    cvss: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H',
  },
};
const DUPLICATE = {
  severity: 'warning',
  code: 'duplicate',
  message: "found 2 duplicate entries for crate 'oldpad'",
  graphs: [
    { Krate: { name: 'oldpad', version: '0.1.0' } },
    { Krate: { name: 'oldpad', version: '0.2.0' } },
  ],
};

function diagnostic(fields: unknown): unknown {
  return { type: 'diagnostic', fields };
}

function summary(checks: Readonly<Record<string, unknown>>): unknown {
  const all = { advisories: CLEAN, bans: CLEAN, licenses: CLEAN, sources: CLEAN };
  return { type: 'summary', fields: { ...all, ...checks } };
}

/** What cargo deny writes to stderr, below a line of cargo. */
function log(...lines: readonly unknown[]): string {
  return ['    Updating crates.io index', ...lines.map((line) => JSON.stringify(line)), ''].join(
    '\n',
  );
}

describe('cargo-deny', () => {
  it('reads an error and a warning, each with the level that cargo deny gives it', () => {
    const report = log(
      { type: 'log', fields: { level: 'INFO', message: 'checking…' } },
      diagnostic(VULNERABILITY),
      diagnostic(DUPLICATE),
      diagnostic({ severity: 'note', code: 'advisory-ignored', message: 'advisory ignored' }),
      summary({
        advisories: { ...CLEAN, errors: 1, notes: 1 },
        bans: { ...CLEAN, warnings: 1 },
      }),
    );
    assert.deepEqual(readReport('cargo-deny', report), {
      findings: [
        {
          severity: 'HIGH',
          score: 7.5,
          ids: ['RUSTSEC-2027-0001', 'CVE-2027-0001'],
          url: 'https://rustsec.org/advisories/RUSTSEC-2027-0001',
          title: 'Pads on the right',
          package: 'leftpad',
          installed: ['1.0.0'],
          fix: '1.0.1',
          advice: 'cargo deny error: vulnerability',
          where: [],
          level: 'alert',
        },
        {
          severity: 'UNKNOWN',
          score: null,
          ids: [],
          url: '',
          title: "found 2 duplicate entries for crate 'oldpad'",
          package: 'oldpad',
          installed: ['0.1.0', '0.2.0'],
          advice: 'cargo deny warning: duplicate',
          where: [],
          level: 'notice',
        },
      ],
      scanned: 'advisories (1 error), bans (1 warning), licenses, sources',
      incomplete: '',
      notes: [],
    });
  });

  it('reads a clean log', () => {
    const report = log(summary({}));
    assert.deepEqual(readReport('cargo-deny', report), {
      findings: [],
      scanned: 'advisories, bans, licenses, sources',
      incomplete: '',
      notes: [],
    });
  });

  it('gives the fix that is next to the installed version', () => {
    const notes = [
      'Solution: Upgrade to >=0.9.4, <1.0.0 OR >=1.0.1 (try `cargo update -p leftpad`)',
    ];
    const report = log(
      diagnostic({ ...VULNERABILITY, notes }),
      summary({ advisories: { ...CLEAN, errors: 1 } }),
    );
    assert.equal(readReport('cargo-deny', report).findings[0]?.fix, '1.0.1');
  });

  it('takes the text of a label when there is no message', () => {
    const unread = {
      severity: 'warning',
      code: 'gather-failure',
      message: '',
      labels: [{ message: 'low confidence in the license text', span: '0.66', line: 1 }],
      graphs: [{ Krate: { name: 'leftpad', version: '1.0.0' } }],
    };
    const report = log(diagnostic(unread), summary({ licenses: { ...CLEAN, warnings: 1 } }));
    const [finding] = readReport('cargo-deny', report).findings;
    assert.equal(finding?.title, 'low confidence in the license text');
  });

  it('says that there is no safe version yet', () => {
    const notes = ['ID: RUSTSEC-2027-0001', 'Solution: No safe upgrade is available!'];
    const report = log(
      diagnostic({ ...VULNERABILITY, notes }),
      summary({ advisories: { ...CLEAN, errors: 1 } }),
    );
    assert.equal(readReport('cargo-deny', report).findings[0]?.fix, null);
  });

  it('reads a diagnostic about the configuration, which names no crate', () => {
    const bug = { severity: 'bug', message: 'unable to read the index' };
    const report = log(diagnostic(bug), summary({ bans: { ...CLEAN, errors: 1 } }));
    const { findings } = readReport('cargo-deny', report);
    assert.deepEqual(findings, [
      {
        severity: 'UNKNOWN',
        score: null,
        ids: [],
        url: '',
        title: 'unable to read the index',
        package: '',
        installed: [],
        advice: 'cargo deny error',
        where: [],
        level: 'alert',
      },
    ]);
  });

  it('names a version once that several graphs have', () => {
    const krate = { name: 'oldpad', version: '0.1.0' };
    const twice = { ...DUPLICATE, graphs: [{ Krate: krate }, { Krate: krate }] };
    const report = log(diagnostic(twice), summary({ bans: { ...CLEAN, warnings: 1 } }));
    assert.deepEqual(readReport('cargo-deny', report).findings[0]?.installed, ['0.1.0']);
  });

  it('is incomplete when the log lacks what the summary counts', () => {
    const report = log(
      diagnostic(VULNERABILITY),
      summary({ advisories: { ...CLEAN, errors: 2 }, bans: { ...CLEAN, warnings: 1 } }),
    );
    const { incomplete, findings } = readReport('cargo-deny', report);
    assert.equal(incomplete, 'the log has 1 of 2 errors; the log has 0 of 1 warning');
    assert.equal(findings.length, 1);
  });

  it('is incomplete when a check of the option did not run', () => {
    const report = log({ type: 'summary', fields: { bans: CLEAN, sources: CLEAN } });
    const checks = ['advisories', 'bans', 'licenses'];
    assert.equal(readReport('cargo-deny', report).incomplete, '');
    assert.equal(readReport('cargo-deny', report, { checks: ['bans'] }).incomplete, '');
    assert.equal(
      readReport('cargo-deny', report, { checks }).incomplete,
      'the check advisories did not run; the check licenses did not run',
    );
  });

  it('refuses a log that does not show a whole run', () => {
    const vulnerability = diagnostic(VULNERABILITY);
    const clean = summary({});
    const unfinished = 'report does not have exactly one summary, so cargo deny did not finish';
    assertRefused('cargo-deny', '', unfinished);
    assertRefused('cargo-deny', log(vulnerability), unfinished);
    assertRefused('cargo-deny', log(clean, clean), unfinished);
    assertRefused('cargo-deny', '{"type":"summary","fie', 'report line 1 is not JSON');
    assertRefused(
      'cargo-deny',
      log({ type: 'summary', fields: {} }),
      'report line 2.fields has no check',
    );
    assertRefused(
      'cargo-deny',
      log(summary({ bans: { errors: -1 } })),
      'report line 2.fields.bans.errors is not a whole number from 0',
    );
  });

  const blank = {
    message: { message: '', labels: [] },
    'graphs[0].Krate.name': { graphs: [{ Krate: { name: '', version: '1.0.0' } }] },
    'graphs[0].Krate.version': { graphs: [{ Krate: { name: 'leftpad', version: '' } }] },
  };
  for (const [place, change] of Object.entries(blank)) {
    it(`refuses a diagnostic with a blank ${place}`, () => {
      const report = log(diagnostic({ ...VULNERABILITY, ...change }), summary({}));
      assertRefused('cargo-deny', report, `report line 2.fields.${place} is empty`);
    });
  }

  it('refuses a check that cargo deny does not have', () => {
    assertRefused(
      'cargo-deny',
      log(summary({})),
      'part.checks[0] is not one of advisories, bans, licenses, sources',
      { checks: ['demo'] },
    );
  });
});
