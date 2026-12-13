#!/usr/bin/env node
/**
 * Writes the one-file installer of Runova Mail, made from its parts in `apps/mail/install`.
 *
 *   node scripts/mail-install.mjs <version> > install.sh
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildInstaller } from '../apps/mail/install/installer.mjs';

const read = (name) =>
  readFileSync(new URL(`../apps/mail/install/${name}`, import.meta.url), 'utf8');

export const installerFor = (version) =>
  buildInstaller(version, {
    template: read('install.template.sh'),
    compose: read('compose.yaml'),
    command: read('runova-mail.sh'),
    garageImage: read('garage-image.txt'),
  });

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.stdout.write(installerFor(process.argv[2] ?? ''));
}
