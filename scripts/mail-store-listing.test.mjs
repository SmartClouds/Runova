import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const listing = readFileSync(
  new URL('../docs/mobile/mail-store-listing.md', import.meta.url),
  'utf8',
).replaceAll('\r\n', '\n');

// What App Store Connect and the Play Console take at most.
for (const [heading, most] of [
  ['Name', 30],
  ['App Store subtitle', 30],
  ['Play short description', 80],
  ['App Store promotional text', 170],
  ['App Store keywords', 100],
  ['Description', 4000],
])
  test(`${heading} fits its store`, () => {
    const text = listing.split(`\n## ${heading}\n`)[1]?.match(/^\n```\n([\s\S]*?)\n```/)?.[1];
    assert.ok(text, 'has a text');
    assert.ok(text.length <= most, `${text.length} of ${most} characters`);
    assert.doesNotMatch(text, /\u2014/);
  });
