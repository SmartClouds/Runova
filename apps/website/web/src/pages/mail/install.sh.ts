import type { APIRoute } from 'astro';
import { BUILD_VERSION } from '../../lib/download/release';
import { mailInstaller } from '../../lib/mail';

// Plain text, so a browser shows it to whoever wants to read it first.
export const GET: APIRoute = () =>
  new Response(mailInstaller(BUILD_VERSION), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
