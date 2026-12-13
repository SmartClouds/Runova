/**
 * Runs the Worker in Cloudflare's own runtime, for the mail server's tests. Miniflare is not among the
 * repository's packages, so the tests say where it is.
 *
 *   node runtime.mjs <folder with miniflare> <mail server address> <secret>
 *
 * It prints the address it listens on and stops when its input closes.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const [folder, server, secret] = process.argv.slice(2);
const { Miniflare } = createRequire(join(folder, 'package.json'))('miniflare');

const worker = new Miniflare({
  modules: true,
  script: readFileSync(new URL('./worker.mjs', import.meta.url), 'utf-8'),
  // As the server uploads it.
  compatibilityDate: '2026-08-01',
  bindings: { MAIL_URL: server, MAIL_SECRET: secret },
  unsafeTriggerHandlers: true,
});
process.stdout.write(`${await worker.ready}\n`);

process.stdin.resume();
process.stdin.on('end', async () => {
  await worker.dispose();
  process.exit(0);
});
