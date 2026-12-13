import type { PinnedImage } from './types.js';

/** What a release writes into mailImage.ts, for the tests of everything that follows from it. */
export const TEST_MAIL_IMAGE: PinnedImage = {
  repository: 'ghcr.io/smartclouds/runova-mail',
  tag: '4.9.0',
  digest: `sha256:${'1'.repeat(64)}`,
  platforms: ['linux/amd64', 'linux/arm64'],
  source: 'vendor',
  publisher: 'Runova',
  resolvedAt: '2026-12-14',
};
