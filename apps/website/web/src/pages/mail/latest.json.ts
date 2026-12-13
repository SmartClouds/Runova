import type { APIRoute } from 'astro';
import { BUILD_VERSION } from '../../lib/download/release';
import { mailLatest } from '../../lib/mail';

export const GET: APIRoute = () =>
  new Response(JSON.stringify(mailLatest(BUILD_VERSION) ?? {}), {
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
