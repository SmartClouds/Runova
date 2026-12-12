import { spawn } from 'node:child_process';
import { killProcessTree, stripAnsi } from '../process/spawnStreaming';
import { withToolPath } from '../toolPaths';

/**
 * Runs a command line the user gave for this project (its tests, its install) the way their
 * terminal would. It is their own command, so it goes to the shell as it is. Nothing an agent or a
 * task file says ever becomes part of it.
 */

/** Only the end is kept: that is where a test run says what failed. */
const OUTPUT_LIMIT = 60_000;

export interface CommandRun {
  /** Null when it was stopped or could not be started. */
  code: number | null;
  output: string;
  timedOut: boolean;
  cancelled: boolean;
}

export interface RunCommandOptions {
  timeoutMs: number;
  signal?: AbortSignal;
  onOutput?: (text: string) => void;
}

export async function runCommandLine(
  command: string,
  cwd: string,
  options: RunCommandOptions,
): Promise<CommandRun> {
  const { signal, timeoutMs, onOutput } = options;
  const stopped: CommandRun = { code: null, output: '', timedOut: false, cancelled: true };
  if (signal?.aborted) return stopped;
  // CI makes test runners run once instead of watching, and installers ask nothing.
  const env = await withToolPath({ ...process.env, CI: 'true', FORCE_COLOR: '0' });
  if (signal?.aborted) return stopped;

  return new Promise((resolve) => {
    const windows = process.platform === 'win32';
    const child = windows
      ? spawn('cmd.exe', ['/d', '/s', '/c', `"${command}"`], {
          cwd,
          env,
          windowsHide: true,
          windowsVerbatimArguments: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        })
      : spawn('/bin/sh', ['-c', command], {
          cwd,
          env,
          // A process group of its own, so stopping it takes its children down too.
          detached: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        });

    let output = '';
    let timedOut = false;
    let cancelled = false;
    let settled = false;
    const take = (text: string) => {
      const clean = stripAnsi(text);
      output = (output + clean).slice(-OUTPUT_LIMIT);
      if (clean) onOutput?.(clean);
    };
    child.stdout.setEncoding('utf8').on('data', take);
    child.stderr.setEncoding('utf8').on('data', take);

    const stop = () => {
      cancelled = true;
      killProcessTree(child);
    };
    signal?.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child);
    }, timeoutMs);

    const finish = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      resolve({ code: timedOut || cancelled ? null : code, output, timedOut, cancelled });
    };
    child.on('error', (error) => {
      take(error.message);
      finish(null);
    });
    child.on('close', (code) => finish(code));
  });
}
