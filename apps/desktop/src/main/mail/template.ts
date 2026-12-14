import { type AnyCatalogTemplate, catalogWith, findCatalogTemplate } from '@runova/core';
import { MAIL_TEMPLATE } from './jobs';

/**
 * The mail server in the App Store's catalog. Its image is written into the catalog by a release, so
 * a build without one has none, and an end-to-end run brings an image of its own.
 */
export function mailTemplate(): AnyCatalogTemplate | null {
  const released = findCatalogTemplate(MAIL_TEMPLATE);
  const image = process.env.RUNOVA_E2E === '1' ? process.env.RUNOVA_E2E_MAIL_IMAGE : undefined;
  if (released || !image) return released;
  return catalogWith(JSON.parse(image)).find(({ id }) => id === MAIL_TEMPLATE) ?? null;
}
