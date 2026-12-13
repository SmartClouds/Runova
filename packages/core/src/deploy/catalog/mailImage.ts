import type { PinnedImage } from './types.js';

/**
 * The mail server's image. It exists once a release has pushed it, so the release writes it in here
 * before it builds the app (scripts/mail-image-pin.mjs). Without it the App Store has no Runova Mail.
 */
export const MAIL_IMAGE: PinnedImage | null = null;
