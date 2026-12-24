import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { messageContext } from '#slack-notify-test/fakes';
import { scanJob } from '#slack-notify-test/parts/evaluate';
import { type SlackPayload, validatePayload } from '#slack-notify/blocks';
import { compose, type Message } from '#slack-notify/message';
import { verifiedSecrets } from '#slack-notify/messages/verified-secrets';
import { Shape } from '#slack-notify/shape';

type Files = Readonly<Record<string, string | { readonly why: string }>>;

const PLACE = 'Demo: src/app.ts, line 7, commit 0123456789ab';
const NO_COUNT =
  'The scan gave no count of verified secrets, so it is not known whether one still works';
const REVOKE =
  'Revoke each one where it was issued: removing it from the code does not, as it stays in the ' +
  'history.';

function build(files: Files, options = {}, needs: unknown = {}): Message {
  const config = new Shape({ file: 'places', ...options }, 'config');
  return verifiedSecrets(config, messageContext({ files, needs }));
}

function post(files: Files, options = {}): SlackPayload {
  const message = build(files, options);
  assert.ok(message.kind === 'post');
  assert.deepEqual([message.level, message.complete], ['alert', true]);
  return validatePayload(compose(message.content));
}

function sections(payload: SlackPayload): readonly string[] {
  return payload.blocks.flatMap((block) =>
    block.type === 'section' && 'text' in block ? [block.text.text] : [],
  );
}

/** A line of `trufflehog --json` with an invented secret in the fields that hold one. */
function finding(git: object, more = {}): string {
  return JSON.stringify({
    SourceMetadata: { Data: { Git: git } },
    DetectorName: 'Demo',
    Verified: true,
    Raw: 'fake-secret',
    RawV2: 'fake-secret',
    Redacted: 'fake-secret',
    ...more,
  });
}

describe('verified-secrets', () => {
  it('posts nothing when the scan names no place', () => {
    for (const files of [{}, { places: '' }, { places: ' \n\n' }]) {
      const message = build(files);
      assert.equal(message.kind, 'nothing');
    }
  });

  it('posts where each secret is', () => {
    const payload = post({ places: `• ${PLACE}\n\n•Other: a.ts\n- b.ts\n* c.ts\n` });
    assert.equal(
      payload.text,
      ':rotating_light: Security alert: TruffleHog verified 4 secrets that still work, in ' +
        'octo/example (main). Revoke each one where it was issued.',
    );
    const [header] = payload.blocks;
    assert.ok(header?.type === 'header');
    assert.equal(
      header.text.text,
      ':rotating_light: Security alert: verified secrets in octo/example (main)',
    );
    assert.deepEqual(sections(payload), [
      `*TruffleHog verified 4 secrets that still work.* ${REVOKE}`,
      `• \`${PLACE}\`\n• \`Other: a.ts\`\n• \`b.ts\`\n• \`c.ts\``,
    ]);
  });

  it('names the branch that was scanned, and who must act', () => {
    const payload = post({ places: PLACE }, { branch: 'release/2.x', mentions: 'U0123456789' });
    assert.match(payload.text, /in octo\/example \(release\/2\.x\)\./u);
    assert.match(sections(payload)[0] ?? '', /<@U0123456789>/u);
  });

  it('shows 20 places and counts the others', () => {
    const places = Array.from({ length: 23 }, (_, index) => `Demo: ${index}.ts`).join('\n');
    const list = sections(post({ places }))[1] ?? '';
    assert.match(list, /`Demo: 19\.ts`\n…and 3 more\.$/u);
    assert.doesNotMatch(list, /20\.ts/u);
  });

  it('keeps a place from linking, formatting or pinging', () => {
    const [, list] = sections(
      post({ places: 'Demo: <!channel> @here `a` <https://evil.example|b>' }),
    );
    assert.equal(
      list,
      '• `Demo: &lt;!channel&gt; @\u200Bhere \u2019a\u2019 &lt;https://evil.example|b&gt;`',
    );
  });

  it('refuses the JSON of a scanner, which holds the secrets, as a list of places', () => {
    const git = finding({ file: 'a.ts', line: 1 });
    for (const content of [git, `${PLACE}\n${git}`, '[\n {', `[${git}]`]) {
      for (const files of [{ places: content }, { places: PLACE, fresh: content }]) {
        assert.throws(
          () => build(files, { 'new-file': 'fresh' }),
          (error: Error) => {
            assert.match(error.message, /^The file of config\.(?:file|new-file) is JSON/u);
            assert.doesNotMatch(error.message, /fake-secret|a\.ts/u);
            return true;
          },
        );
      }
    }
  });

  it('refuses a file in UTF-16, in which it cannot tell the JSON of a scanner', () => {
    const places = Buffer.from(`\uFEFF${finding({ file: 'a.ts' })}`, 'utf16le').toString('utf8');
    assert.throws(() => build({ places }), {
      name: 'InputError',
      message: 'The file of config.file is not text in UTF-8.',
    });
  });

  it('refuses what a scanner prints for people, which holds the secrets too', () => {
    const outputs = [
      'Found verified result\nDetector Type: Demo\nRaw result: fake-secret\nFile: a.ts',
      'Finding:     key = "fake-secret"\nSecret:      fake-secret\nFile:        a.ts',
      'RuleID,Commit,File,SymlinkFile,Secret\ndemo-key,0123456,a.ts,,fake-secret',
      '<?xml version="1.0" encoding="UTF-8"?>\n<failure message="fake-secret"></failure>',
    ];
    for (const places of outputs) {
      assert.throws(() => build({ places }), {
        name: 'InputError',
        message:
          'The file of config.file is the output of a scanner, which can hold the secrets. ' +
          'It must have one place on each line.',
      });
    }
  });

  it('takes the places from the output of TruffleHog, and nothing else', () => {
    const places = [
      finding({ file: 'src/a.ts', line: 12, commit: '0123456789abcdef' }),
      '',
      finding({ file: 'b.md', line: 0, commit: 'fedcba987654' }),
      finding({}, { DetectorName: '' }),
      '{}',
      finding({ file: 'c.ts', line: 1 }, { Verified: false }),
    ].join('\n');
    const payload = post({ places }, { format: 'trufflehog' });
    assert.equal(
      sections(payload)[1],
      [
        '• `Demo: src/a.ts, line 12, commit 0123456789ab`',
        '• `Demo: b.md, commit fedcba987654`',
        '• `unknown detector: unknown file, commit unknown`',
        '• `unknown detector: unknown file, commit unknown`',
      ].join('\n'),
    );
    assert.doesNotMatch(JSON.stringify(payload), /fake-secret|c\.ts/u);
  });

  it('names only the line that is not the output of TruffleHog', () => {
    const broken = {
      'Line 2 of the file is not JSON': '{}\nfake-secret',
      'Line 1 of the file is not an object': '"fake-secret"',
      'Line 3 of the file.SourceMetadata is not an object':
        '{}\n\n{"SourceMetadata":"fake-secret"}',
    };
    for (const [message, places] of Object.entries(broken)) {
      assert.throws(() => build({ places }, { format: 'trufflehog' }), { message });
    }
  });

  it('fails when secrets were counted but no place is named', () => {
    const options = { count: '{needs.scan.outputs.verified}' };
    assert.throws(() => build({}, options, scanJob('failure', { verified: '2' })), {
      name: 'InputError',
      message: 'The scan counted verified secrets, but the file of config.file names none.',
    });
    assert.equal(build({}, options, scanJob('failure', { verified: '0' })).kind, 'nothing');
  });

  it('says that a scan without a count and a place has no result', () => {
    const options = { count: '{needs.scan.outputs.verified}', 'new-file': 'fresh' };
    const needs = scanJob('failure', { verified: ' ' });
    for (const message of [build({}), build({ places: '\n' }, options, needs)]) {
      assert.equal(message.kind, 'nothing');
      assert.deepEqual(message.gaps, [NO_COUNT]);
    }
    const fresh = build({ fresh: PLACE }, options, needs);
    assert.ok(fresh.kind === 'post');
    assert.deepEqual([fresh.complete, fresh.gaps], [false, [NO_COUNT]]);
    assert.ok(sections(compose(fresh.content)).includes(`:x: ${NO_COUNT}.`));
    assert.deepEqual(build({}, options, scanJob('success', { verified: '0' })).gaps, []);
    post({ places: PLACE });
  });

  it('refuses a count that is not a number when no place is named', () => {
    const options = { count: '{needs.scan.outputs.verified}' };
    for (const verified of ['none', '-1']) {
      const needs = scanJob('failure', { verified });
      assert.throws(() => build({}, options, needs), {
        name: 'InputError',
        message: 'config.count does not give a whole number.',
      });
      assert.equal(build({ places: PLACE }, options, needs).kind, 'post');
    }
  });

  it('fails when a file cannot be read', () => {
    assert.throws(() => build({ places: { why: 'it is too large' } }), {
      name: 'InputError',
      message: 'The file of config.file is not readable: it is too large.',
    });
  });

  describe('new findings of gitleaks', () => {
    const FRESH = 'demo-key: docs/a.md, line 3, commit fedcba987654';

    it('tells them from the verified secrets', () => {
      const payload = post(
        { places: PLACE, fresh: FRESH },
        { 'new-file': 'fresh', 'when-new': 'Accept it if it is *not* a secret.' },
      );
      assert.equal(
        payload.text,
        ':rotating_light: Security alert: TruffleHog verified 1 secret that still works, and ' +
          'gitleaks has 1 new finding in the history, in octo/example (main). The message says ' +
          'what to do.',
      );
      assert.deepEqual(sections(payload), [
        `*TruffleHog verified 1 secret that still works.* ${REVOKE}\n` +
          '*gitleaks has 1 new finding in the history.* Accept it if it is *not* a secret.',
        `*Verified secrets*\n• \`${PLACE}\``,
        `*New findings*\n• \`${FRESH}\``,
      ]);
    });

    it('posts them without a verified secret too', () => {
      const [opening, ...lists] = sections(
        post({ fresh: `${FRESH}\n${FRESH}` }, { 'new-file': 'fresh', count: '0' }),
      );
      assert.match(opening ?? '', /^\*gitleaks has 2 new findings in the history\.\* Check each/u);
      assert.equal(lists.length, 1);
    });
  });

  it('refuses a configuration that it does not know', () => {
    const refused: readonly (readonly [object, string])[] = [
      [{ file: null }, 'config has no file'],
      [{ format: 'json' }, 'config.format is not one of lines, trufflehog'],
      [{ files: 'a' }, 'config has unknown keys: files'],
      [{ 'when-not-posted': ' ' }, 'config.when-not-posted is empty'],
    ];
    for (const [options, message] of refused) {
      assert.throws(() => build({ places: PLACE }, options), { name: 'ShapeError', message });
    }
  });
});
