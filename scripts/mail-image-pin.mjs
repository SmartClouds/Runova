#!/usr/bin/env node
/**
 * Writes the mail server's image into the App Store's catalog. Only a release does this, after it
 * has pushed the image and before it builds the desktop app.
 *
 *   node scripts/mail-image-pin.mjs <repository> <version> <digest>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const file = new URL('../packages/core/src/deploy/catalog/mailImage.ts', import.meta.url);
const NONE = 'export const MAIL_IMAGE: PinnedImage | null = null;\n';

const SHAPES = {
  repository: /^ghcr\.io\/[a-z0-9-]+\/runova-mail$/,
  version: /^\d+\.\d+\.\d+(-[0-9a-z.]+)?$/,
  digest: /^sha256:[0-9a-f]{64}$/,
  day: /^\d{4}-\d{2}-\d{2}$/,
};

export function pinnedSource(source, pin) {
  for (const [name, shape] of Object.entries(SHAPES)) {
    if (!shape.test(pin[name] ?? '')) throw new Error(`${pin[name]} is not a ${name}.`);
  }
  const text = source.replaceAll('\r\n', '\n');
  if (!text.endsWith(NONE))
    throw new Error('mailImage.ts already has an image, or looks different.');
  return text.slice(0, -NONE.length).concat(`export const MAIL_IMAGE: PinnedImage | null = {
  repository: '${pin.repository}',
  tag: '${pin.version}',
  digest: '${pin.digest}',
  platforms: ['linux/amd64', 'linux/arm64'],
  source: 'vendor',
  publisher: 'Runova',
  resolvedAt: '${pin.day}',
};
`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [repository, version, digest] = process.argv.slice(2);
  const day = new Date().toISOString().slice(0, 10);
  writeFileSync(
    file,
    pinnedSource(readFileSync(file, 'utf8'), { repository, version, digest, day }),
  );
  console.log(`The App Store offers ${repository}:${version}@${digest}`);
}
