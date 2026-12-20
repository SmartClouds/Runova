import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { APIRoute, GetStaticPaths } from 'astro';

/**
 * The pictures in the help articles. They live with the articles in the desktop app's folder, so
 * the app and the site show the same files; the build writes each one here as it is.
 */

const dir = resolve(process.cwd(), '../../desktop/src/shared/help/images');

export const getStaticPaths = (() => {
  let names: string[] = [];
  try {
    names = readdirSync(dir).filter((name) => /^[a-z0-9][a-z0-9-]*\.webp$/.test(name));
  } catch {
    // No pictures yet.
  }
  return names.map((name) => ({ params: { name } }));
}) satisfies GetStaticPaths;

export const GET: APIRoute = ({ params }) =>
  new Response(readFileSync(resolve(dir, String(params.name))), {
    headers: { 'Content-Type': 'image/webp' },
  });
