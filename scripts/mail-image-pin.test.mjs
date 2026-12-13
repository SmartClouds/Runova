import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { pinnedSource } from './mail-image-pin.mjs';

const path = new URL('../packages/core/src/deploy/catalog/mailImage.ts', import.meta.url);
const source = readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
const digest = `sha256:${'ab'.repeat(32)}`;
const pin = {
  repository: 'ghcr.io/smartclouds/runova-mail',
  version: '4.10.0',
  digest,
  day: '2027-01-02',
};

test('in the repository there is no image yet, so nobody is offered one that can not be fetched', () => {
  assert.match(source, /export const MAIL_IMAGE: PinnedImage \| null = null;\n$/);
});

test('the release writes the image it pushed into the catalog', () => {
  const pinned = pinnedSource(source, pin);

  assert.ok(pinned.startsWith(source.split('export const')[0]));
  const value = /= (\{[\s\S]+\});\n$/.exec(pinned)?.[1];
  assert.deepEqual(Function(`return (${value})`)(), {
    repository: pin.repository,
    tag: '4.10.0',
    digest,
    platforms: ['linux/amd64', 'linux/arm64'],
    source: 'vendor',
    publisher: 'Runova',
    resolvedAt: '2027-01-02',
  });
});

test('it takes nothing but an image, a version, a digest and a day', () => {
  for (const wrong of [
    { repository: "ghcr.io/x', evil: '" },
    { version: 'latest' },
    { digest: 'sha256:12' },
    { day: 'today' },
  ]) {
    assert.throws(() => pinnedSource(source, { ...pin, ...wrong }), /is not a/);
  }
});

test('a file that looks different is not written over', () => {
  assert.throws(() => pinnedSource(pinnedSource(source, pin), pin), /already/);
});

// The release workflow is only run by a release, so its order is checked here.
test('the release pushes the image before it builds what needs it', () => {
  const cd = readFileSync(
    new URL('../.github/workflows/cd.yml', import.meta.url),
    'utf8',
  ).replaceAll('\r\n', '\n');
  const job = (id) => {
    const start = cd.indexOf(`\n  ${id}:\n`);
    assert.notEqual(start, -1, id);
    const end = cd.slice(start + 1).search(/\n {2}[a-z][\w-]*:\n/);
    return end < 0 ? cd.slice(start) : cd.slice(start, start + 1 + end);
  };

  assert.match(job('build-mail-image'), /platforms: linux\/amd64,linux\/arm64/);
  assert.match(job('build'), /needs: \[[^\]]*build-mail-image/);
  assert.match(job('build-website-images'), /needs: \[[^\]]*build-mail-image/);
  const build = job('build');
  assert.ok(build.indexOf('mail-image-pin.mjs') > 0);
  assert.ok(build.indexOf('mail-image-pin.mjs') < build.indexOf('Build core package'));
});
