import assert from 'node:assert/strict';
import { test } from 'node:test';

import { messageContext } from '#slack-notify-test/fakes';
import { validatePayload } from '#slack-notify/blocks';
import { InputError, ShapeError } from '#slack-notify/errors';
import { compose } from '#slack-notify/message';
import { release } from '#slack-notify/messages/release';
import type { JobResult, RunContext } from '#slack-notify/run';
import { Shape } from '#slack-notify/shape';

const REPO_URL = 'https://github.com/octo/example';
const DIGEST = `sha256:${'ab12'.repeat(16)}`;

type Json = Readonly<Record<string, unknown>>;
type Needs = Readonly<Record<string, JobResult | Json>>;

interface Case {
  readonly needs?: Needs;
  readonly event?: Json;
  readonly ref?: string;
  readonly refType?: RunContext['refType'];
}

const PASSED: Needs = { build: 'success', publish: 'success' };

/** The event of a published release, with `changes` to what GitHub says of it. */
function published(tag: string, changes: Json = {}): Json {
  return {
    repository: { default_branch: 'main' },
    release: {
      tag_name: tag,
      name: `Demo ${tag}`,
      html_url: `${REPO_URL}/releases/tag/${encodeURIComponent(tag)}`,
      prerelease: /\d-?[a-z]/u.test(tag),
      ...changes,
    },
  };
}

function jobs(needs: Needs): Json {
  const entries = Object.entries(needs).map(([id, job]) => [
    id,
    typeof job === 'string' ? { result: job, outputs: {} } : job,
  ]);
  return Object.fromEntries(entries) as Json;
}

/** The message for `config`, as the texts that a reader sees. */
function post(config: Json, { needs = PASSED, event, ref = 'v1.2.3', refType = 'tag' }: Case = {}) {
  const context = messageContext({
    needs: jobs(needs),
    event: event ?? published('v1.2.3'),
    env: { GITHUB_REF_NAME: ref, GITHUB_REF_TYPE: refType },
  });
  const message = release(new Shape({ name: 'demo', ...config }, 'config'), context);
  assert.equal(message.kind, 'post');
  assert.ok(message.kind === 'post');
  const { content, level, what, complete } = message;
  validatePayload(compose(content));
  const fields = (content.groups ?? []).flatMap((group) => group.fields);
  return {
    level,
    what,
    complete,
    header: content.header,
    text: content.text,
    opening: content.opening,
    fields: Object.fromEntries(fields.map(({ title, lines }) => [title, lines.join('\n')])),
    footer: JSON.stringify(content.footer),
  };
}

function refuses(config: Json, options: Case, reason: RegExp): void {
  assert.throws(
    () => post(config, options),
    (error) => error instanceof InputError && reason.test(error.message),
  );
}

/** What the announcement says of the release after its name. */
function kindOf(config: Json, tag = 'v1.2.3', changes: Json = {}): string | undefined {
  return post(config, eventOf(tag, changes)).opening[0]?.split('*: ')[1];
}

/** What a notification gives as the reason of a failure. */
function why(needs: Needs): string {
  return post({}, { needs }).text.replace(/^.*1\.2\.3: /u, '');
}

function eventOf(tag: string, changes: Json = {}): Case {
  return { event: published(tag, changes) };
}

const NPM = '[npm](https://www.npmjs.com/package/demo/v/{release.version})';

test('a published release needs only a name', () => {
  const message = post({});
  assert.equal(message.level, 'ok');
  assert.equal(message.complete, true);
  assert.equal(message.what, 'the release announcement');
  assert.equal(message.header, null);
  assert.deepEqual(message.opening, [':rocket: *demo 1.2.3 is published*: a stable release.']);
  assert.equal(message.text, ':rocket: demo 1.2.3 is published: a stable release.');
  assert.deepEqual(message.fields, {
    Release: `<${REPO_URL}/releases/tag/v1.2.3|Demo v1.2.3>`,
  });
});

test('the registry, own fields and the digest are shown', () => {
  const message = post({
    registry: NPM,
    digest: DIGEST,
    fields: [
      { title: 'Image', text: '`octo/web:{release.tag}`' },
      { title: 'Notes', text: '{github.event.release.notes}' },
    ],
  });
  assert.match(
    message.opening[0] ?? '',
    /\*demo 1\.2\.3 is on <https:\/\/www\.npmjs\.com\/package\/demo\/v\/1\.2\.3\|npm>\*/u,
  );
  assert.equal(message.fields['Image'], '`octo/web:v1.2.3`');
  assert.equal(message.fields['Digest'], `\`${DIGEST}\``);
  assert.equal('Notes' in message.fields, false);
});

test('the kind of a release follows its tag', () => {
  const kinds: readonly (readonly [string, string])[] = [
    ['1.2.3', 'a stable release'],
    ['v1.2.3.post1', 'a stable release'],
    ['v1.2.3-alpha.1', 'an alpha pre-release'],
    ['v1.2.3a1', 'an alpha pre-release'],
    ['v1.2.3-beta', 'a beta pre-release'],
    ['v1.2.3b2', 'a beta pre-release'],
    ['v1.2.3-rc.1', 'a release candidate'],
    ['v1.2.3-RC1', 'a release candidate'],
    ['v1.2.3rc4', 'a release candidate'],
    ['v1.2.3-next.5', 'a pre-release'],
    ['v1.2.3-0', 'a pre-release'],
    ['v1.2.3.dev1', 'a pre-release'],
  ];
  for (const [tag, kind] of kinds) {
    const prerelease = kind !== 'a stable release';
    const { opening } = post({}, { event: published(tag, { prerelease }) });
    assert.equal(opening[0], `:rocket: *demo ${tag.replace('v', '')} is published*: ${kind}.`);
  }
});

test('the configuration can say which release is the Latest one', () => {
  assert.equal(kindOf({ latest: 'v1.2.3' }), 'the Latest release.');
  assert.equal(kindOf({ latest: 'v2.0.0' }), 'a stable release that is not marked Latest.');
  assert.equal(
    kindOf({ latest: '{steps.latest.outputs.tag}' }),
    'a stable release; whether it is the Latest release could not be read.',
  );
  assert.equal(kindOf({ latest: 'v1.2.2' }, 'v1.2.3-rc.1'), 'a release candidate.');
  assert.equal(
    kindOf({ latest: 'v1.2.3-rc.1' }, 'v1.2.3-rc.1'),
    'a release candidate, but GitHub marks it as the Latest release.',
  );
});

test('a release from another branch is a maintenance release', () => {
  const main = post({ branch: 'main', latest: 'v1.2.3' });
  assert.match(main.opening[0] ?? '', /: the Latest release from `main`\.$/u);
  assert.match(main.footer, /Branch `main`/u);

  const other = post({ branch: 'release/1.x', latest: 'v2.0.0' });
  assert.match(other.opening[0] ?? '', /: a 1\.x maintenance release from `release\/1\.x`\.$/u);
  assert.match(other.footer, /Branch `release\/1\.x`/u);

  const wrong = post({ branch: 'release/1.x', latest: 'v1.2.3' });
  assert.match(wrong.opening[0] ?? '', /, but GitHub marks it as the Latest release\.$/u);

  assert.match(post({}).footer, /Tag `v1\.2\.3`/u);
});

test('the npm tag is said, and has to be the one of the version', () => {
  const first = (npmTag: string, tag: string) =>
    post({ 'npm-tag': npmTag }, { event: published(tag) }).opening[0] ?? '';
  assert.match(first('latest', 'v1.2.3'), /a stable release\. Its npm tag is `latest`\.$/u);
  assert.match(first('rc', 'v1.2.3-rc.1'), /Its npm tag is `rc`\.$/u);
  assert.match(first('none', 'v1.2.3'), /A newer release has taken its npm tag\.$/u);
  refuses({ 'npm-tag': 'latest' }, { event: published('v1.2.3-rc.1') }, /npm-tag is not/u);
  refuses({ 'npm-tag': 'rc' }, {}, /npm-tag is not/u);
});

test('the next step can differ between a stable release and a pre-release', () => {
  const both = { 'when-released': { stable: 'Bump `web`.', 'pre-release': '`latest` stays.' } };
  const candidate = { event: published('v1.2.3-rc.1') };
  assert.equal(post(both).opening[1], 'Bump `web`.');
  assert.equal(post(both, candidate).opening[1], '`latest` stays.');
  assert.equal(post({ 'when-released': 'Tell {release.tag}.' }).opening[1], 'Tell v1.2.3.');
  assert.equal(post({ 'when-released': { stable: 'Bump.' } }, candidate).opening.length, 1);
});

test('a maintenance release can have its own next step', () => {
  const own = { stable: 'Bump `web`.', 'pre-release': 'Wait.', maintenance: 'Stay on 1.x.' };
  const next = (given: Json = {}, tag = 'v1.2.3') =>
    post({ branch: 'release/1.x', 'when-released': own, ...given }, { event: published(tag) })
      .opening[1];
  assert.equal(next(), 'Stay on 1.x.');
  assert.equal(next({ branch: 'main' }), 'Bump `web`.');
  assert.equal(next({}, 'v1.2.3-rc.1'), 'Wait.');
  assert.equal(next({ 'when-released': { stable: 'Bump `web`.' } }), 'Bump `web`.');
});

test('a release without a name goes by its tag', () => {
  for (const name of [null, '', '  ', '\u200B']) {
    const { fields } = post({}, { event: published('v1.2.3', { name }) });
    assert.equal(fields['Release'], `<${REPO_URL}/releases/tag/v1.2.3|v1.2.3>`);
  }
});

test('a pushed tag and a manual run can be released', () => {
  const event = { repository: { default_branch: 'main' } };
  const pushed = post({}, { event, ref: 'v2.0.0-rc.1' });
  assert.match(
    pushed.opening[0] ?? '',
    /\*demo 2\.0\.0-rc\.1 is published\*: a release candidate/u,
  );
  assert.equal(pushed.fields['Release'], `<${REPO_URL}/releases/tag/v2.0.0-rc.1|v2.0.0-rc.1>`);

  const manual: Case = { event, ref: 'main', refType: 'branch' };
  assert.match(post({ tag: 'v1.0.0' }, manual).opening[0] ?? '', /demo 1\.0\.0 is published/u);
  refuses({}, manual, /config\.tag has to name one/u);
});

test('a release whose values do not agree is not announced', () => {
  refuses({ version: '1.2.4' }, {}, /not the version of the tag/u);
  const other = eventOf('plugin/v1.2.3', { prerelease: false });
  refuses({ version: '1.2.3' }, other, /not the version of the tag/u);
  refuses({ version: 'plugin/v1.2.3' }, other, /not the version of the tag/u);
  refuses({ 'tag-pattern': String.raw`v[\d.]+` }, other, /does not match config\.tag-pattern/u);
  refuses({ 'tag-pattern': String.raw`v2\..+` }, {}, /does not match config\.tag-pattern/u);
  refuses({ 'tag-pattern': '1' }, {}, /does not match config\.tag-pattern/u);
  refuses({ 'tag-pattern': '(' }, {}, /is not a regular expression/u);
  refuses({}, eventOf('v1.2.3', { prerelease: true }), /do not agree/u);
  refuses({}, eventOf('v1.2.3-rc.1', { prerelease: false }), /do not agree/u);
  refuses({ 'pre-release': 'maybe' }, {}, /not true or false/u);
  refuses({ digest: 'sha256:123' }, {}, /config\.digest is not/u);
  refuses({ branch: 'a branch' }, {}, /config\.branch is not/u);
  const urls = [
    '',
    'https://github.com/octo/other/releases/tag/v1.2.3',
    `${REPO_URL}/releases/tag/v1.2.4`,
    `${REPO_URL}/releases/tag/%`,
  ];
  for (const url of urls) {
    refuses({}, eventOf('v1.2.3', { html_url: url }), /URL of the release/u);
  }
});

test('a pattern that would never end on a tag is stopped', { timeout: 20_000 }, () => {
  const pattern = { 'tag-pattern': String.raw`v?(\d+[.]?)*` };
  assert.equal(post(pattern).level, 'ok');
  refuses(pattern, eventOf(`v${'1'.repeat(60)}x`, { prerelease: false }), /takes too long/u);
});

test('a pre-release with the name of a method is one like others', () => {
  assert.equal(kindOf({}, 'v1.2.3-constructor.1'), 'a pre-release.');
});

test('a tag that is not a version is released as it is', () => {
  const event = published('plugin/v1.2.3', { name: null, prerelease: false });
  const config = { 'tag-pattern': 'plugin/v.+', latest: 'plugin/v1.2.3' };
  const message = post(config, { event });
  assert.equal(message.level, 'ok');
  assert.equal(
    message.opening[0],
    ':rocket: *demo plugin/v1.2.3 is published*: the Latest release.',
  );
  const url = `${REPO_URL}/releases/tag/plugin%2Fv1.2.3`;
  assert.equal(message.fields['Release'], `<${url}|plugin/v1.2.3>`);

  const page = { html_url: `${REPO_URL}/releases/tag/plugin/v1.2.3`, prerelease: true };
  assert.equal(kindOf({}, 'nightly', { prerelease: true }), 'a pre-release.');
  assert.equal(kindOf({}, 'plugin/v1.2.3', page), 'a pre-release.');
  assert.equal(
    kindOf({ branch: '1.x' }, 'nightly', { prerelease: false }),
    'a maintenance release from `1.x`.',
  );
});

test('only a version can be used as one in an announcement', () => {
  const texts: readonly Json[] = [
    { registry: NPM },
    { 'when-released': 'Use `{release.version}`.' },
    { fields: [{ title: 'Version', text: '{release.version}' }] },
  ];
  for (const tag of ['latest', 'v1.2', 'v01.2.3', 'v1.2.3-', 'v1.2.3-rc.01', 'plugin/v1.2.3']) {
    const options = eventOf(tag, { prerelease: false });
    for (const config of texts) {
      refuses(config, options, /uses \{release\.version\}, but the tag is not a version/u);
    }
    const unused = { 'when-failed': 'Withdraw {release.version}.' };
    assert.equal(post(unused, options).level, 'ok');
    const failed = post({ registry: NPM, ...unused }, { ...options, needs: { build: 'failure' } });
    assert.ok(failed.opening[0]?.includes(`Withdraw ${tag}.`));
  }
});

test('without an event, a tag that is not a version needs the mark', () => {
  const pushed: Case = { event: {}, ref: 'nightly' };
  refuses({}, pushed, /config\.pre-release has to give the mark/u);
  const { opening } = post({ 'pre-release': 'true' }, pushed);
  assert.equal(opening[0], ':rocket: *demo nightly is published*: a pre-release.');
});

test('a released tag cannot format, ping, link or name a value', () => {
  const tag = 'v1<!channel>*`@here|{run.url}<https://example.com|x>';
  const config = { fields: [{ title: 'Tag', text: '`{release.tag}` {release.tag}' }] };
  const message = post(config, { event: published(tag, { name: null, prerelease: false }) });
  const shown = '&lt;!channel&gt;∗’@\u200Bhere|{run.url}&lt;https://example.com|x&gt;';
  assert.equal(message.opening[0], `:rocket: *demo v1${shown} is published*: a stable release.`);
  assert.equal(
    message.fields['Release'],
    `<${REPO_URL}/releases/tag/${encodeURIComponent(tag)}|v1${shown.replaceAll('|', '│')}>`,
  );
  assert.equal(message.fields['Tag'], `\`v1${shown.replace('∗', '*')}\` v1${shown}`);
});

test('a value that a job promised has to be there when every job passed', () => {
  for (const key of ['version', 'pre-release', 'branch', 'npm-tag', 'digest']) {
    const config = { [key]: '{needs.publish.outputs.value}' };
    refuses(config, {}, new RegExp(`config\\.${key} is empty`, 'u'));
    const failed = post(config, { needs: { build: 'success', publish: 'failure' } });
    assert.equal(failed.level, 'alert');
  }
});

test('the configuration can give the mark, the version and a tag with build metadata', () => {
  const marked = post(
    { 'pre-release': '{github.event.release.prerelease}' },
    { event: published('v1.2.3', { prerelease: true }) },
  );
  assert.match(marked.opening[0] ?? '', /: a pre-release\.$/u);
  const built = published('v1.2.3+7', { prerelease: false });
  assert.match(post({ version: '1.2.3' }, { event: built }).opening[0] ?? '', /demo 1\.2\.3 is/u);
});

test('a failed release says every job, how it ended and what that means', () => {
  const config = {
    registry: 'npm',
    'publish-job': 'publish',
    jobs: [
      { job: 'test', title: 'Tests' },
      { job: 'scan', title: 'Scan', 'when-failed': 'Nothing reached npm.' },
      { job: 'publish', title: 'Publish' },
    ],
    mentions: 'U0123ABC',
  };
  const message = post(config, {
    needs: { test: 'success', scan: 'failure', publish: 'skipped' },
  });
  assert.equal(message.level, 'alert');
  assert.equal(message.what, 'that the release failed');
  assert.equal(message.header, ':x: Release failed: demo 1.2.3');
  assert.equal(message.text, ':x: Release failed: demo 1.2.3: Scan failed.');
  assert.deepEqual(message.opening, [
    '*demo 1.2.3 was not published*: Scan failed. Nothing reached npm. ' +
      "The run's log says why. <@U0123ABC>",
  ]);
  assert.equal(
    message.fields['Jobs'],
    ':white_check_mark: Tests\n:x: Scan failed\n:x: Publish did not run',
  );
  assert.match(message.fields['Release'] ?? '', /\|Demo v1\.2\.3>$/u);
});

test('a release announcement pings nobody', () => {
  assert.doesNotMatch(JSON.stringify(post({ mentions: 'U0123ABC' })), /U0123ABC/u);
});

test('a job that did not run or was cancelled is said as such', () => {
  assert.equal(why({ build: 'success', publish: 'skipped' }), 'publish did not run.');
  assert.equal(why({ build: 'cancelled', publish: 'skipped' }), 'build was cancelled.');
  assert.equal(
    why({ build: 'failure', scan: 'cancelled', publish: 'skipped' }),
    'build failed; scan was cancelled.',
  );
  assert.equal(why({ build: 'skipped', publish: 'skipped' }), 'no job ran.');
});

test('the result of the job that publishes says how far the release came', () => {
  const config = { registry: 'npm', 'publish-job': 'publish' };
  const opening = (publish: JobResult, verify: JobResult) =>
    post(config, { needs: { publish, verify } }).opening[0] ?? '';
  const twice = /did not finish\*: .* This version may be on npm already, so check it before/u;
  assert.match(opening('failure', 'skipped'), twice);
  assert.match(opening('cancelled', 'skipped'), twice);
  assert.match(
    opening('skipped', 'failure'),
    /demo 1\.2\.3 was not published\*: verify failed\. T/u,
  );

  const message = post(config, { needs: { publish: 'success', verify: 'failure' } });
  assert.equal(message.level, 'alert');
  assert.equal(message.what, 'that the checks of a release failed');
  assert.equal(message.header, ':rotating_light: Published, but checks failed: demo 1.2.3');
  assert.match(
    message.opening[0] ?? '',
    /^\*demo 1\.2\.3 is on npm, but its checks did not all pass\*: verify failed\. Check the/u,
  );
});

test('a release that several jobs publish is out only when all of them passed', () => {
  const config = { registry: 'Docker Hub and PyPI', 'publish-job': ['images', 'packages'] };
  const message = (images: JobResult, packages: JobResult, verify: JobResult) =>
    post(config, { needs: { images, packages, verify } });
  const opening = (...results: Parameters<typeof message>) => message(...results).opening[0] ?? '';

  assert.match(opening('success', 'success', 'failure'), /is on Docker Hub and PyPI, but its/u);
  assert.match(opening('skipped', 'skipped', 'failure'), /demo 1\.2\.3 was not published\*/u);
  const partly = /did not finish\*: .* This version may be on Docker Hub and PyPI already/u;
  assert.match(opening('failure', 'skipped', 'skipped'), partly);
  assert.match(opening('cancelled', 'skipped', 'skipped'), partly);
  assert.match(opening('success', 'failure', 'skipped'), partly);
  assert.match(opening('success', 'skipped', 'skipped'), partly);
  assert.equal(message('success', 'success', 'success').level, 'ok');
  refuses({ 'publish-job': ['images', 'deploy'] }, { needs: { images: 'success' } }, /"deploy"/u);
  assert.throws(() => post({ 'publish-job': [] }), ShapeError);
});

test('the words of the job come before those of the release and of the action', () => {
  const config = {
    'publish-job': 'publish',
    'when-failed': 'Ask {github.event.repository.owner}.',
    jobs: [{ job: 'build', 'when-failed': 'Nothing was built.' }],
  };
  const event = { ...published('v1.2.3'), repository: { owner: 'octo*cat' } };
  const opening = (needs: Needs) => post(config, { needs, event }).opening[0] ?? '';
  assert.match(opening({ build: 'failure', publish: 'skipped' }), /Nothing was built\. The run/u);
  const general = opening({ build: 'success', publish: 'failure' });
  assert.match(general, /publish failed\. Ask octo∗cat\. The run/u);
  assert.doesNotMatch(general, /may be/u);
});

test('an advisory job neither stops a release nor is hidden', () => {
  const config = { jobs: [{ job: 'gates', title: 'Gates', advisory: true }, 'publish'] };
  const ok = post(config, { needs: { gates: 'failure', publish: 'success' } });
  assert.equal(ok.level, 'ok');
  assert.equal(ok.fields['Jobs'], ':warning: Gates failed (advisory)');

  const both = post(
    { ...config, 'when-failed': 'Try again.' },
    { needs: { gates: 'failure', publish: 'failure' } },
  );
  assert.equal(both.level, 'alert');
  assert.match(both.text, /Gates failed; publish failed\.$/u);
  assert.equal(both.fields['Jobs'], ':warning: Gates failed (advisory)\n:x: publish failed');

  const blocked = post(config, { needs: { gates: 'failure', publish: 'skipped' } });
  assert.match(blocked.text, /Gates failed; publish did not run\.$/u);
});

test('the words of an advisory job count only when no other job stopped', () => {
  const config = {
    jobs: [
      { job: 'gates', advisory: true, 'when-failed': 'A gate is down.' },
      { job: 'publish', 'when-failed': 'Nothing is public.' },
    ],
  };
  const opening = (publish: JobResult) =>
    post(config, { needs: { gates: 'failure', publish } }).opening[0] ?? '';
  assert.match(opening('failure'), /\. Nothing is public\. The run/u);
  assert.match(opening('skipped'), /\. A gate is down\. The run/u);
});

test('the words of a job that did not run count only when the version is out', () => {
  const config = {
    'publish-job': 'publish',
    jobs: [
      { job: 'gates', advisory: true, 'when-failed': 'A gate is down.' },
      { job: 'publish', 'when-failed': 'It may be public.' },
      { job: 'verify', 'when-failed': 'Install it by hand.' },
    ],
  };
  const opening = (gates: JobResult, publish: JobResult, verify: JobResult) =>
    post(config, { needs: { gates, publish, verify } }).opening[0] ?? '';
  const verify = /verify did not run\. Install it by hand\. The run/u;
  assert.match(opening('success', 'success', 'skipped'), verify);
  assert.match(opening('skipped', 'success', 'skipped'), verify);
  assert.match(opening('failure', 'success', 'skipped'), verify);
  assert.match(opening('success', 'skipped', 'skipped'), /verify did not run\. The run/u);
  assert.match(opening('success', 'failure', 'skipped'), /publish failed\. It may be public\. T/u);
});

test('a job that the configuration does not list cannot fail unseen', () => {
  const needs: Needs = { sign: 'failure', build: 'success' };
  const message = post({ jobs: ['build'] }, { needs });
  assert.equal(message.level, 'alert');
  assert.equal(message.fields['Jobs'], ':white_check_mark: build\n:x: sign failed');
});

test('a release without jobs has to be said to have none', () => {
  refuses({}, { needs: {} }, /needs input has no job/u);
  assert.equal(post({ jobs: [] }, { needs: {} }).level, 'ok');
});

test('a mistake in the configuration is refused', () => {
  const shapes: readonly Json[] = [
    { label: 'demo' },
    { name: ' ' },
    { jobs: [{ job: 'build', heading: 'Build' }] },
    { jobs: [{ title: 'Build' }] },
    { jobs: [{ job: 'build', advisory: 'yes' }] },
    { 'when-released': { latest: 'text' } },
  ];
  for (const config of shapes) {
    assert.throws(() => post(config), ShapeError);
  }
});

test('a job that needs does not have is refused, whatever the results', () => {
  for (const needs of [PASSED, { build: 'failure' }] satisfies Needs[]) {
    for (const config of [
      { jobs: ['deploy'] },
      { jobs: ['build', { job: 'deploy', advisory: true }] },
      { 'publish-job': 'deploy' },
    ]) {
      refuses(config, { needs }, /needs has no job "deploy"/u);
    }
  }
});

test('a failed release is posted with any tag and any URL, without their formatting', () => {
  const tag = 'v1<!channel>*`@here';
  const event = published(tag, { name: null, html_url: 'https://example.com', prerelease: 'x' });
  const message = post({ version: '' }, { event, needs: { check: 'failure' } });
  const shown = JSON.stringify([message.text, message.opening, message.fields]);
  assert.equal(message.level, 'alert');
  assert.doesNotMatch(shown, /<!channel>|@here|example\.com/u);
  assert.match(message.opening[0] ?? '', /demo v1&lt;!channel&gt;∗’@\u200Bhere did not finish/u);
  assert.match(message.fields['Release'] ?? '', /^<https:\/\/github\.com\/octo\/example\/rel/u);
});

test('the name of a release and the ID of a job cannot format, ping or link', () => {
  const name = '*Demo* <https://example.com|here> <!everyone> @channel';
  const { fields } = post({}, { event: published('v1.2.3', { name }) });
  assert.equal(
    fields['Release'],
    `<${REPO_URL}/releases/tag/v1.2.3|` +
      '∗Demo∗ &lt;https://example.com│here&gt; &lt;!everyone&gt; @\u200Bchannel>',
  );
  const message = post({}, { needs: { '<!here>': 'failure' } });
  assert.equal(message.fields['Jobs'], ':x: &lt;!here&gt; failed');
});

test('a tag that failed before it became a release is not linked', () => {
  const event = { repository: { default_branch: 'main' } };
  const config = { 'publish-job': 'publish' };
  const before = post(config, { event, needs: { tag: 'failure', publish: 'skipped' } });
  assert.equal(before.fields['Tag'], '`v1.2.3`');
  assert.equal('Release' in before.fields, false);
  const after = post(config, { event, needs: { publish: 'success', verify: 'failure' } });
  assert.match(after.fields['Release'] ?? '', /\/releases\/tag\/v1\.2\.3\|v1\.2\.3>$/u);
});

test('an error names the place and never the value', () => {
  const secret = 'not-a-real-secret';
  for (const key of ['version', 'pre-release', 'npm-tag', 'digest', 'tag']) {
    assert.throws(
      () => post({ [key]: secret }),
      (error) => error instanceof InputError && !error.message.includes(secret),
    );
  }
});
