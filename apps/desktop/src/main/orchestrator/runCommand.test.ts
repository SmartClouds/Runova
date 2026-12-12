import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tempDir } from '../../test/main/fixtures';
import { runCommandLine } from './runCommand';

const script = (dir: string, name: string, body: string) =>
  writeFileSync(join(dir, `${name}.cjs`), body);

describe('runCommandLine', { timeout: 30_000 }, () => {
  it('runs in the folder, keeps both streams and gives the exit code', async () => {
    const dir = tempDir();
    script(
      dir,
      'fail',
      "console.log('out', process.env.CI); console.error('err'); process.exit(3)",
    );
    const seen: string[] = [];
    const run = await runCommandLine('node fail.cjs', dir, {
      timeoutMs: 20_000,
      onOutput: (text) => seen.push(text),
    });
    expect(run).toMatchObject({ code: 3, timedOut: false, cancelled: false });
    expect(run.output).toContain('out true');
    expect(run.output).toContain('err');
    expect(seen.join('')).toContain('out true');
  });

  it('takes a command line as the user wrote it, quotes and all', async () => {
    const dir = tempDir();
    script(dir, 'say', 'console.log(process.argv.slice(2).join("|"))');
    const run = await runCommandLine('node say.cjs "two words" && node say.cjs next', dir, {
      timeoutMs: 20_000,
    });
    expect(run.output.replace(/\r/g, '')).toBe('two words\nnext\n');
  });

  it('keeps the end of a long output', async () => {
    const dir = tempDir();
    script(dir, 'long', "console.log('x'.repeat(200000)); console.log('the end')");
    const run = await runCommandLine('node long.cjs', dir, { timeoutMs: 20_000 });
    expect(run.output.length).toBeLessThanOrEqual(60_000);
    expect(run.output.trimEnd().endsWith('the end')).toBe(true);
  });

  it('can be stopped, and stops by itself when it takes too long', async () => {
    const dir = tempDir();
    script(dir, 'wait', "console.log('up'); setTimeout(() => {}, 60000)");
    const stop = new AbortController();
    const run = runCommandLine('node wait.cjs', dir, {
      timeoutMs: 60_000,
      signal: stop.signal,
      onOutput: () => stop.abort(),
    });
    expect(await run).toMatchObject({ code: null, cancelled: true, timedOut: false });
    const slow = await runCommandLine('node wait.cjs', dir, { timeoutMs: 1_000 });
    expect(slow).toMatchObject({ code: null, cancelled: false, timedOut: true });
    const early = await runCommandLine('node wait.cjs', dir, {
      timeoutMs: 1_000,
      signal: AbortSignal.abort(),
    });
    expect(early.cancelled).toBe(true);
  });
});
