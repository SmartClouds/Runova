// Helpers for main.mjs and post.mjs. Plain Node, no dependencies: the runner runs these with its
// own Node before (and after) anything is installed.

import { spawnSync } from 'node:child_process';
import { existsSync, rmSync, statfsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';

/** Every job's temp folder is <TEMP_ROOT>/runova-ci-XXXXXX. */
export const TEMP_PREFIX = 'runova-ci-';

/**
 * Directly under /tmp rather than in the runner's own temp folder: macOS caps Unix socket paths at
 * 104 bytes, and the tests make sockets in their temp folders. /tmp itself is a symlink on macOS,
 * so the real path, which is what a process's working directory reports anyway.
 */
export const TEMP_ROOT = '/tmp';

/** Why this job gets no cleanup, or null when it does. */
export function skipReason() {
  if (process.env.RUNNER_ENVIRONMENT !== 'self-hosted') {
    return 'GitHub-hosted runners start clean every job.';
  }
  if (process.platform === 'win32') return 'There is no Windows version of this cleanup.';
  return null;
}

/**
 * Whether node_modules stays in the workspace between jobs. The Mac mini runs on a hard disk,
 * where deleting node_modules after every job and linking ~1,400 packages back in at the start of
 * the next took minutes. Its checkouts set `clean: false` for the same reason, and main.mjs
 * clears everything else at the start of the job instead. better-sqlite3 loads its prebuilt
 * binary before the one the end-to-end jobs rebuild for Electron, so a node_modules an e2e job
 * left behind still works under Node.
 */
export function keepsDependencies() {
  return process.platform === 'darwin';
}

/**
 * Deletes the untracked and ignored files in the workspace: builds, reports, caches, and
 * node_modules unless `keepDependencies`. Tracked files stay, and so does .git, which the next
 * checkout fetches into.
 */
export function cleanWorkspace({ keepDependencies = false } = {}) {
  const workspace = process.env.GITHUB_WORKSPACE;
  if (!workspace || !existsSync(join(workspace, '.git'))) {
    console.log('No checkout here.');
    return;
  }
  // -x ignores .gitignore, but still honours an -e pattern. One without a slash matches the
  // node_modules of every package, not only the root's.
  const args = [
    '-C',
    workspace,
    'clean',
    '-ffdx',
    ...(keepDependencies ? ['-e', 'node_modules'] : []),
  ];
  const kept = keepDependencies ? ', node_modules kept' : '';
  const result = run('git', [...args, '--quiet']);
  if (result.status === 0) {
    console.log(`Cleaned ${workspace}${kept}.`);
    return;
  }
  // Files a container wrote as root. git cannot delete them, removeTree can.
  const left = run('git', [...args, '-n']).stdout.split('\n');
  for (const line of left) {
    const path = line.replace(/^Would remove /, '').trim();
    if (path && path !== line.trim()) removeTree(join(workspace, path));
  }
  const after = run('git', [...args, '-n']).stdout.trim();
  if (after) throw new Error(`Still in the workspace:\n${after}`);
  console.log(`Cleaned ${workspace}${kept}.`);
}

export function run(command, args, options = {}) {
  return spawnSync(command, args, { encoding: 'utf8', timeout: 600_000, ...options });
}

export function warn(message) {
  console.log(`::warning title=Runner cleanup::${message}`);
}

/**
 * How many jobs other than this one `ps -A -o pid=,ppid=,command=` shows running. A runner runs
 * each job in a Runner.Worker process, and this step is one of its descendants, so any other
 * worker is another runner's job on the same machine.
 */
export function otherJobsIn(psOutput, self) {
  const processes = new Map();
  for (const line of psOutput.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (match) processes.set(Number(match[1]), { ppid: Number(match[2]), command: match[3] });
  }
  const ancestors = new Set();
  for (let pid = self; processes.has(pid) && !ancestors.has(pid); pid = processes.get(pid).ppid) {
    ancestors.add(pid);
  }
  let others = 0;
  for (const [pid, { command }] of processes) {
    if (/\bRunner\.Worker\b/.test(command) && !ancestors.has(pid)) others++;
  }
  return others;
}

/** Seconds in a `ps -o etime` value, which reads [[days-]hours:]minutes:seconds. */
export function etimeSeconds(etime) {
  const match = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(etime.trim());
  if (!match) return null;
  const [, days = '0', hours = '0', minutes, seconds] = match;
  return ((Number(days) * 24 + Number(hours)) * 60 + Number(minutes)) * 60 + Number(seconds);
}

/** No job here runs anywhere near this long, so a process this old outlived its job. */
export const STRAY_AFTER_SECONDS = 12 * 60 * 60;

/**
 * The processes in `ps -A -o pid=,ppid=,uid=,etime=,command=` that an earlier job left running:
 * this user's, started from this runner's work folder, adopted by launchd or init (parent 1) once
 * their job's processes were gone, and older than STRAY_AFTER_SECONDS. The runner kills a job's
 * orphans when the job ends, but not one that slipped out of its process tree.
 */
export function strayProcessesIn(psOutput, { uid, workRoot, minAgeSeconds = STRAY_AFTER_SECONDS }) {
  const prefix = workRoot.endsWith('/') ? workRoot : `${workRoot}/`;
  const strays = [];
  for (const line of psOutput.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
    if (!match) continue;
    const [, pid, ppid, owner, etime, command] = match;
    if (Number(ppid) !== 1 || Number(owner) !== uid || !command.startsWith(prefix)) continue;
    const age = etimeSeconds(etime);
    if (age === null || age < minAgeSeconds) continue;
    strays.push({ pid: Number(pid), age, command });
  }
  return strays;
}

/**
 * The `count` processes using the most CPU in `ps -A -o pid=,pcpu=,etime=,command=`, busiest
 * first, each as one line for the log.
 */
export function busiestProcessesIn(psOutput, count = 8) {
  const rows = [];
  for (const line of psOutput.split('\n')) {
    const match = /^\s*(\d+)\s+([\d.]+)\s+(\S+)\s+(.*)$/.exec(line);
    if (match)
      rows.push({ pid: match[1], cpu: Number(match[2]), etime: match[3], command: match[4] });
  }
  rows.sort((a, b) => b.cpu - a.cpu);
  return rows
    .slice(0, count)
    .map(
      (r) =>
        `${r.cpu.toFixed(0).padStart(5)}%  ${r.pid.padStart(7)}  ${r.etime.padStart(11)}  ${r.command.slice(0, 160)}`,
    );
}

/** The jobs other runners are running on this machine, or null when `ps` could not tell. */
export function otherJobs() {
  const result = run('ps', ['-A', '-o', 'pid=,ppid=,command='], { timeout: 30_000 });
  return result.status === 0 ? otherJobsIn(result.stdout, process.pid) : null;
}

let dockerChecked;

/** True on Linux when this user can reach the Docker daemon. The Mac runs no Docker jobs. */
export function dockerWorks() {
  if (dockerChecked === undefined) {
    dockerChecked =
      process.platform === 'linux' &&
      run('docker', ['info', '--format', '{{.ServerVersion}}'], { timeout: 30_000 }).status === 0;
  }
  return dockerChecked;
}

/** Bytes free on the workspace's disk, or null when that could not be read. */
export function freeBytes() {
  try {
    const stats = statfsSync(process.env.GITHUB_WORKSPACE ?? homedir());
    return stats.bavail * stats.bsize;
  } catch {
    return null;
  }
}

export function gigabytes(bytes) {
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

/**
 * Less than this free is short. Two jobs at once on the Linux machine take several GB between them,
 * and on 2026-12-11 (run 526) they used up the last 7 GB, which crashed both runners.
 */
export const SHORT_BELOW = 15 * 1024 ** 3;

export function diskIsShort() {
  const free = freeBytes();
  return free !== null && free < SHORT_BELOW;
}

/**
 * The website images an earlier version left, out of `docker image ls` lines that read
 * `<repository>:<tag>`, newest first. The end-to-end job tags them with the app's version, so a
 * release never makes the old ones dangling. The newest of each stays: a job on the other runner
 * may have built it just now and not started it yet.
 */
export function replacedWebsiteImages(lines) {
  const seen = new Set();
  return lines.filter((line) => {
    const match = /^(runova-website-[a-z-]+):(?!<none>)\S+$/.exec(line);
    if (!match) return false;
    if (seen.has(match[1])) return true;
    seen.add(match[1]);
    return false;
  });
}

/** Container, network and volume names the tests give the Docker objects they make on the host. */
export const TEST_NAMES = /^(runova-(test|e2e|pebble|challtestsrv|wpc|acme|nginx|files)-|e28-)/;
/** Images the tests build. A container of one of these is a test's, whatever its name. */
export const TEST_IMAGES = /^runova-(test-server|backup-targets|nginx-harness|nginx-upstream)(:|$)/;

/** The format `docker inspect` gets for leftoverContainersIn. */
export const CONTAINER_FORMAT =
  '{{.Id}}\t{{.Name}}\t{{.Config.Image}}\t{{.HostConfig.NetworkMode}}\t{{.Created}}';

/**
 * The containers an earlier job left, out of `docker inspect` lines in CONTAINER_FORMAT for every
 * container there is, and created at least `minAgeMs` before `now`:
 *
 * - `tests`: the tests' own, by name or image.
 * - `orphans`: any that share the network of a container that is gone. A test that ran a helper
 *   inside a test server's network (the mail installer's registry) and crashed before it stopped
 *   it leaves one: it keeps running after the server is removed, with no network at all, and holds
 *   on to its volume, so no prune ever frees that.
 *
 * With another job running on the machine, only old ones may go (a running job's are young).
 */
export function leftoverContainersIn(lines, { now = Date.now(), minAgeMs = 0 } = {}) {
  const containers = lines
    .map((line) => line.trim().split('\t'))
    .filter((fields) => fields.length === 5)
    .map(([id, name, image, mode, created]) => ({
      id,
      name: name.replace(/^\//, ''),
      image,
      mode,
      created: Date.parse(created),
    }));
  const known = new Set(containers.flatMap(({ id, name }) => [id, name]));
  // A creation time that does not parse only counts as old when age does not matter.
  const old = containers.filter(({ created }) => minAgeMs === 0 || now - created >= minAgeMs);
  return {
    tests: old
      .filter(({ name, image }) => TEST_NAMES.test(name) || TEST_IMAGES.test(image))
      .map(({ id }) => id),
    orphans: old
      .filter(({ mode }) => mode.startsWith('container:') && !known.has(mode.slice(10)))
      .map(({ id }) => id),
  };
}

/**
 * Removes the images and build cache that newer ones replaced. Other tagged images stay, they are
 * what the next job uses, and Docker itself keeps whatever is in use.
 */
export function dockerImages() {
  const list = run('docker', ['image', 'ls', '--format', '{{.Repository}}:{{.Tag}}']);
  const replaced = list.status === 0 ? replacedWebsiteImages(list.stdout.split('\n')) : [];
  // Not forced, so an image a container still uses stays.
  if (replaced.length > 0) run('docker', ['image', 'rm', ...replaced]);
  console.log(`Website images of earlier versions: ${replaced.join(', ') || 'none'}.`);
  // Dangling: the layers a rebuilt test server or a newer pull replaced.
  const images = run('docker', ['image', 'prune', '--force']);
  console.log(images.stdout.trim().split('\n').at(-1) ?? '');
  // Build cache nothing has used for a week, or for a day when the disk is short.
  const age = diskIsShort() ? '24h' : '168h';
  const cache = run('docker', ['builder', 'prune', '--force', '--filter', `until=${age}`]);
  console.log(`Build cache unused for ${age}: ${cache.stdout.trim().split('\n').at(-1) ?? ''}`);
  // Anonymous volumes no container uses any more (named ones stay, a prune leaves them alone since
  // Docker 23). A forced `docker rm` without -v leaves the container's anonymous volumes behind,
  // and the mail installer's test left a registry full of images that way on every run.
  const volumes = run('docker', ['volume', 'prune', '--force']);
  console.log(`Unused anonymous volumes: ${volumes.stdout.trim().split('\n').at(-1) ?? ''}`);
  // So a log of a short disk says what Docker holds.
  if (diskIsShort()) console.log(run('docker', ['system', 'df']).stdout.trim());
}

/**
 * Deletes a folder and everything in it. Test containers write into bind-mounted temp folders as
 * root, and the runner's user cannot delete those files, so whatever is left goes from a throwaway
 * container (the busybox image the system tests already use).
 */
export function removeTree(path) {
  try {
    rmSync(path, { recursive: true, force: true, maxRetries: 3 });
    return true;
  } catch (error) {
    if (!dockerWorks()) {
      warn(`Could not delete ${path}: ${error.message}`);
      return false;
    }
    const result = run('docker', [
      'run',
      '--rm',
      '--network',
      'none',
      '--mount',
      `type=bind,source=${dirname(path)},target=/clean`,
      'busybox:1.37',
      'rm',
      '-rf',
      `/clean/${basename(path)}`,
    ]);
    if (result.status !== 0) {
      warn(`Could not delete ${path}: ${error.message}; as root: ${result.stderr.trim()}`);
      return false;
    }
    return true;
  }
}
