// Runs after every other step of the job, passed, failed or cancelled, and removes what the job
// left on a self-hosted runner's disk.
//
// Every job: the .NET build servers its builds left running, the test containers, networks and
// volumes a failed or cancelled test never removed, the workspace, node_modules and build output
// included, and the job's temp folder (main.mjs).
// The next job's checkout would wipe the workspace anyway, so deleting it now costs nothing. The
// Mac is the exception: it keeps node_modules, and main.mjs clears the rest of the workspace at
// the start of the next job (keepsDependencies in shared.mjs says why). Rust build output that a
// job keeps in the tool cache stays too, until the disk runs short.
//
// Once a day, since these take longer and only grow slowly: packages nothing uses any more in
// the pnpm store, NuGet's packages folder and the native-module header caches, the .NET and Node
// versions setup-dotnet and setup-node have replaced in the tool cache, replaced Docker images, old
// build cache and anonymous volumes no container uses. What is still in use stays, so the next job does not download it again. The
// Docker part does not wait for the day to pass when the disk is short, here or in main.mjs.
//
// A machine can have more than one runner (smartvpn has two). The test containers carry no mark
// of the job that made them, so while another job is running there only those older than any job
// runs are removed: one job's cleanup used to delete the containers another job's tests were still
// using. The rest of what a busy machine leaves goes with the next job that ends alone, or once it
// is old enough. The daily steps are safe either way: each
// runner has its own pnpm store and tool cache, and Docker's prune leaves what is in use.
//
// Nothing here fails the job. A step that goes wrong prints a warning and the rest still run.

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  CONTAINER_FORMAT,
  cleanWorkspace,
  diskIsShort,
  dockerImages,
  dockerWorks,
  freeBytes,
  gigabytes,
  keepsDependencies,
  leftoverContainersIn,
  otherJobs,
  removeTree,
  run,
  STRAY_AFTER_SECONDS,
  skipReason,
  TEMP_PREFIX,
  TEMP_ROOT,
  TEST_NAMES,
  warn,
} from './shared.mjs';

const DAY_MS = 24 * 60 * 60 * 1000;
/** A cache entry nothing has read for this long goes. */
const UNUSED_AFTER_MS = 30 * DAY_MS;

const workspace = process.env.GITHUB_WORKSPACE;
const toolCache = process.env.RUNNER_TOOL_CACHE;

// Kept on purpose: Composer's download cache for the WordPress connector jobs.
const KEEP_VOLUMES = new Set(['runova-wpc-composer-cache']);

function step(title, work) {
  console.log(`::group::${title}`);
  try {
    work();
  } catch (error) {
    warn(`${title}: ${error.message}`);
  } finally {
    console.log('::endgroup::');
  }
}

function dockerLines(args) {
  const result = run('docker', args);
  if (result.status !== 0) throw new Error(`docker ${args[0]} failed: ${result.stderr.trim()}`);
  return result.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

/**
 * Removes the test containers, networks and volumes earlier jobs left. With other jobs running on
 * the machine (`alone` false), only containers older than any job runs go: both of smartvpn's
 * runners are busy most of the time, so waiting for a quiet moment let a cancelled job's test
 * servers, each with a Docker of its own full of images, pile up until the disk was full.
 */
function dockerLeftovers(alone) {
  const all = dockerLines(['ps', '-a', '--quiet']);
  const { tests, orphans } =
    all.length === 0
      ? { tests: [], orphans: [] }
      : leftoverContainersIn(dockerLines(['inspect', '--format', CONTAINER_FORMAT, ...all]), {
          minAgeMs: alone ? 0 : STRAY_AFTER_SECONDS * 1000,
        });
  const doomed = [...new Set([...tests, ...orphans])];
  if (doomed.length > 0) {
    // -v takes their anonymous volumes along (the test servers keep Docker's layers in one).
    run('docker', ['rm', '--force', '--volumes', ...doomed]);
  }
  const removed = `${tests.length} test containers and ${orphans.length} left without a network`;
  if (!alone) {
    const hours = STRAY_AFTER_SECONDS / 3600;
    console.log(`Removed ${removed}, older than ${hours} hours since other jobs are running.`);
    return;
  }
  const networks = dockerLines(['network', 'ls', '--format', '{{.Name}}']).filter((name) =>
    TEST_NAMES.test(name),
  );
  for (const name of networks) run('docker', ['network', 'rm', name]);
  const volumes = dockerLines(['volume', 'ls', '--quiet']).filter(
    (name) => TEST_NAMES.test(name) && !KEEP_VOLUMES.has(name),
  );
  if (volumes.length > 0) run('docker', ['volume', 'rm', '--force', ...volumes]);
  console.log(`Removed ${removed}, ${networks.length} networks and ${volumes.length} volumes.`);
}

/**
 * Stops the MSBuild nodes and the C# compiler server that `dotnet build` leaves running. When the
 * job ends, the runner kills every process the job left behind, and on smartvpn killing these
 * took over ten minutes once: Server core's tests had passed, and the job still ran out of time
 * and was cancelled. Only this runner's own .NET (setup-dotnet installs it into the tool cache),
 * and these servers only answer a client of the same install, so another runner's build on the
 * same machine is left alone.
 */
function dotnetBuildServers() {
  if (!toolCache) return;
  const home = join(toolCache, 'dotnet');
  const dotnet = join(home, process.platform === 'win32' ? 'dotnet.exe' : 'dotnet');
  const ps = run('ps', ['-A', '-o', 'command='], { timeout: 30_000 });
  const running =
    ps.status === 0 && ps.stdout.split('\n').some((line) => line.startsWith(`${home}/`));
  if (!existsSync(dotnet) || !running) {
    console.log("No .NET build server of this runner's is running.");
    return;
  }
  const result = run(dotnet, ['build-server', 'shutdown'], { timeout: 120_000 });
  if (result.status !== 0) {
    throw new Error(result.stderr.trim() || result.stdout.trim() || `exited with ${result.status}`);
  }
  console.log(result.stdout.trim());
}

function jobTemp() {
  const tmp = process.env.STATE_tmpdir;
  if (!tmp) {
    console.log('This job had no temp folder of its own.');
    return;
  }
  // Only ever the folder main.mjs made.
  const root = realpathSync(TEMP_ROOT);
  if (!tmp.startsWith(join(root, TEMP_PREFIX))) throw new Error(`Refusing to delete ${tmp}.`);
  if (removeTree(tmp)) console.log(`Deleted ${tmp}.`);
}

function pnpmStore() {
  // The runner's own store (main.mjs sets pnpm_config_store_dir), apart from the Mac user's.
  // Pruning while this job's node_modules is still there keeps what this commit uses.
  if (!workspace || !existsSync(join(workspace, 'node_modules'))) {
    console.log('This job installed no packages.');
    return;
  }
  const result = run('pnpm', ['store', 'prune'], { cwd: workspace });
  if (result.error || result.status !== 0) {
    throw new Error(`pnpm store prune failed: ${result.error?.message ?? result.stderr.trim()}`);
  }
  console.log(result.stdout.trim());
}

/** Reading a file updates its access time here, unless the disk is mounted with noatime. */
function accessTimesWork(dir) {
  const probe = join(dir, '.runova-cleanup-probe');
  try {
    writeFileSync(probe, 'probe');
    const old = new Date(Date.now() - 2 * DAY_MS);
    utimesSync(probe, old, new Date());
    readFileSync(probe);
    return statSync(probe).atimeMs > old.getTime() + DAY_MS;
  } catch {
    return false;
  } finally {
    rmSync(probe, { force: true });
  }
}

/**
 * Whether any file under `path` was read since then. Only files count: listing a folder, which
 * this walk does itself, updates the folder's access time.
 */
function usedRecently(path, since) {
  let stats;
  try {
    stats = statSync(path);
  } catch {
    return false;
  }
  if (!stats.isDirectory()) return stats.atimeMs > since;
  for (const name of readdirSync(path)) {
    if (usedRecently(join(path, name), since)) return true;
  }
  return false;
}

function subfolders(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(dir, entry.name));
  } catch {
    return [];
  }
}

/** Deletes every entry `depth` levels down in `dir` that nothing has read for a month. */
function pruneUnused(dir, depth) {
  if (!existsSync(dir)) return;
  if (!accessTimesWork(dir)) {
    console.log(`${dir}: this disk does not keep access times, so it is left alone.`);
    return;
  }
  const since = Date.now() - UNUSED_AFTER_MS;
  let entries = [dir];
  for (let level = 0; level < depth; level++) entries = entries.flatMap(subfolders);
  let removed = 0;
  for (const entry of entries) {
    if (!usedRecently(entry, since) && removeTree(entry)) removed++;
  }
  // A NuGet package with no version left.
  if (depth > 1) {
    for (const parent of subfolders(dir)) {
      if (readdirSync(parent).length === 0) rmSync(parent, { recursive: true, force: true });
    }
  }
  console.log(`${dir}: removed ${removed} of ${entries.length} unused for 30 days.`);
}

function unusedCaches() {
  const home = homedir();
  // ~/.nuget/packages/<id>/<version>.
  pruneUnused(process.env.NUGET_PACKAGES || join(home, '.nuget', 'packages'), 2);
  // Headers for native module builds, one folder per Electron or Node version.
  pruneUnused(join(home, '.electron-gyp'), 1);
  pruneUnused(
    process.platform === 'darwin'
      ? join(home, 'Library', 'Caches', 'node-gyp')
      : join(home, '.cache', 'node-gyp'),
    1,
  );
  // Package metadata from the feeds. A locked restore with the packages on disk needs none of it.
  const nuget = run('dotnet', ['nuget', 'locals', 'http-cache', '--clear']);
  if (nuget.status === 0) console.log("Cleared NuGet's HTTP cache.");
}

function parseVersion(name) {
  const match = /^(\d+)\.(\d+)\.(\d+)(-.+)?$/.exec(name);
  if (!match) return null;
  return { parts: match.slice(1, 4).map(Number), prerelease: match[4] ?? '' };
}

function compareVersions(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a.parts[i] !== b.parts[i]) return a.parts[i] - b.parts[i];
  }
  if (a.prerelease === b.prerelease) return 0;
  if (!a.prerelease) return 1;
  if (!b.prerelease) return -1;
  return a.prerelease.localeCompare(b.prerelease, 'en', { numeric: true });
}

/**
 * In a folder of version-named folders, keeps the newest of each group and deletes the rest.
 * `groupOf` maps a version to its group, `keepable` says whether a folder may be the one kept.
 */
function keepNewest(dir, groupOf, keepable = () => true) {
  const newest = new Map();
  const all = [];
  for (const path of subfolders(dir)) {
    const version = parseVersion(path.slice(dir.length + 1));
    if (!version) continue;
    const entry = { path, version, group: groupOf(version) };
    all.push(entry);
    if (!keepable(path)) continue;
    const best = newest.get(entry.group);
    if (!best || compareVersions(entry.version, best.version) > 0) newest.set(entry.group, entry);
  }
  let removed = 0;
  for (const entry of all) {
    const best = newest.get(entry.group);
    if (!best || best === entry || compareVersions(entry.version, best.version) > 0) continue;
    if (removeTree(entry.path)) removed++;
  }
  return removed;
}

function toolCacheVersions() {
  if (!toolCache) return;
  const minor = ({ parts }) => `${parts[0]}.${parts[1]}`;

  // Our own .NET folder (DOTNET_INSTALL_DIR in the workflows). setup-dotnet adds each new patch of
  // the 11.0.1xx band next to the old ones, and global.json rolls forward to the newest.
  const dotnet = join(toolCache, 'dotnet');
  if (existsSync(dotnet)) {
    // The SDK by feature band (11.0.1xx), the rest by runtime version (11.0).
    const band = ({ parts }) => `${parts[0]}.${parts[1]}.${Math.floor(parts[2] / 100)}`;
    let removed = keepNewest(join(dotnet, 'sdk'), band);
    removed += keepNewest(join(dotnet, 'host', 'fxr'), minor);
    removed += keepNewest(join(dotnet, 'templates'), minor);
    for (const folder of ['shared', 'packs']) {
      for (const framework of subfolders(join(dotnet, folder))) {
        removed += keepNewest(framework, minor);
      }
    }
    console.log(`.NET: removed ${removed} replaced versions.`);
  }

  // setup-node's folders, node/<version>/<arch>, finished ones marked by <arch>.complete. The
  // newest finished one of each major version is the one a `node-version: "26"` picks.
  const node = join(toolCache, 'node');
  if (existsSync(node)) {
    const complete = (path) => readdirSync(path).some((name) => name.endsWith('.complete'));
    const removed = keepNewest(node, ({ parts }) => String(parts[0]), complete);
    console.log(`Node: removed ${removed} replaced versions.`);
  }
}

/** Free space below which the kept Rust build output goes. */
const RUST_OUTPUT_MIN_FREE = 50 * 1024 ** 3;

/**
 * Cargo's output that jobs keep between runs in <tool cache>/cargo-target (the Mobile iOS and
 * Mobile Android jobs set CARGO_TARGET_DIR there). Cargo never deletes old artifacts, so it only
 * grows; once the disk is short it goes, and the next run builds from scratch.
 */
function rustBuildOutput() {
  if (!toolCache) return;
  const dir = join(toolCache, 'cargo-target');
  if (!existsSync(dir)) {
    console.log('No Rust build output kept here.');
    return;
  }
  const free = freeBytes();
  if (free === null || free >= RUST_OUTPUT_MIN_FREE) {
    console.log(`Kept ${dir}${free === null ? '' : `, ${gigabytes(free)} free`}.`);
    return;
  }
  if (removeTree(dir)) console.log(`Deleted ${dir}: only ${gigabytes(free)} free.`);
}

/** True once a day per machine, for the slower steps. */
function dailyDue() {
  if (!toolCache) return false;
  const dir = join(toolCache, 'runova-cleanup');
  const stamp = join(dir, 'last-daily');
  try {
    if (Date.now() - statSync(stamp).mtimeMs < DAY_MS) return false;
  } catch {
    // Never ran here.
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(stamp, new Date().toISOString());
  return true;
}

const skip = skipReason();
if (skip) {
  console.log(`Nothing to do: ${skip}`);
} else {
  const before = freeBytes();
  if (dockerWorks()) {
    step('Test containers, networks and volumes', () => {
      const others = otherJobs();
      if (others === null) {
        console.log('Could not tell whether other jobs are running here, so only old ones go.');
      } else if (others > 0) {
        const who = others === 1 ? 'Another job is' : `${others} other jobs are`;
        console.log(`${who} running on this machine, so only old ones go.`);
      }
      dockerLeftovers(others === 0);
    });
  }
  if (dailyDue()) {
    // Not on the Mac: a prune reads the whole store, slow on its hard disk, and deleting the
    // store's links folder there once took 12 minutes.
    if (!keepsDependencies()) step('pnpm store', pnpmStore);
    step('Unused NuGet packages and native headers', unusedCaches);
    step('Replaced .NET and Node versions', toolCacheVersions);
    if (dockerWorks()) step('Replaced Docker images and old build cache', dockerImages);
  } else if (diskIsShort() && dockerWorks()) {
    step('Replaced Docker images and build cache, since the disk is short', dockerImages);
  }
  step('.NET build servers', dotnetBuildServers);
  step('Rust build output', rustBuildOutput);
  if (keepsDependencies()) {
    console.log(
      "The workspace stays: this runner keeps node_modules, and the next job's start clears the rest.",
    );
  } else {
    step('Workspace', cleanWorkspace);
  }
  // Last, since TMPDIR still points into it for everything above.
  step("The job's temp folder", jobTemp);
  const after = freeBytes();
  if (before !== null && after !== null) {
    console.log(`Freed ${gigabytes(Math.max(0, after - before))}, ${gigabytes(after)} free.`);
  }
}
