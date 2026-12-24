import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { scopeOf } from '#slack-notify-test/fakes';
import { finding } from '#slack-notify-test/invented';
import { firstLine, lastSegment, onePerAdvisory, placeOf } from '#slack-notify/advisories';
import type { Finding } from '#slack-notify/finding';

describe('placeOf', () => {
  it('leaves out the directory of the repository', () => {
    const place = placeOf(
      '/work/example/web/pnpm-lock.yaml',
      scopeOf({ env: { GITHUB_WORKSPACE: '/work/example' } }),
    );
    assert.equal(place, 'web/pnpm-lock.yaml');
  });

  it('gives only the name of a file in another directory of a runner', () => {
    const elsewhere = scopeOf({ env: { GITHUB_WORKSPACE: '/work/example' } });
    assert.equal(placeOf('/work/example-2/web/uv.lock', elsewhere), 'uv.lock');
    assert.equal(placeOf('/work/uv.lock', scopeOf()), 'uv.lock');
    assert.equal(placeOf(String.raw`C:\work\Demo.csproj`, scopeOf()), 'Demo.csproj');
  });

  it('keeps a relative path', () => {
    assert.equal(placeOf(String.raw`src\Demo.csproj`, scopeOf()), 'src/Demo.csproj');
  });
});

/** What the one finding for `findings` says of development. */
function said(...findings: readonly Finding[]): readonly unknown[] {
  return onePerAdvisory(findings).map(({ development }) => development);
}

describe('onePerAdvisory', () => {
  it('says that only development needs a package unless a finding denies it', () => {
    const dev = finding({ development: true });
    const runtime = finding({ development: false });
    assert.deepEqual(said(dev, runtime), [false]);
    assert.deepEqual(said(runtime, dev), [false]);
    assert.deepEqual(said(finding(), dev), [true]);
    assert.deepEqual(said(finding(), runtime, dev), [false]);
    assert.ok(!('development' in (onePerAdvisory([finding(), finding()])[0] ?? {})));
  });
});

describe('lastSegment', () => {
  it('gives the last part of the path of an https URL', () => {
    const url = 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc/?from=a/b#c/d';
    assert.equal(lastSegment(url), 'GHSA-aaaa-bbbb-cccc');
  });

  it('gives nothing for anything else', () => {
    for (const url of ['', 'https://example.com', 'http://example.com/a', 'GHSA-aaaa']) {
      assert.equal(lastSegment(url), '');
    }
  });
});

describe('firstLine', () => {
  it('gives the first line of text', () => {
    assert.equal(firstLine('\r\n## Impact\r\n\r\n  Pads too much. \r\nMore.'), 'Pads too much.');
    assert.equal(firstLine('# Only a heading'), '');
  });
});
