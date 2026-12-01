import { execFile } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { ExplorerFileIndex } from '../../shared/apiTypes';

const execFileAsync = promisify(execFile);

/**
 * Where the index stops. Past this a result list is not what anyone needs, and the renderer
 * would be holding a few megabytes of paths to scan on every keystroke.
 */
export const MAX_INDEXED_FILES = 20000;
const GIT_TIMEOUT_MS = 20000;
/** Comfortably more than MAX_INDEXED_FILES paths worth of output. */
const GIT_MAX_BUFFER = 16 * 1024 * 1024;
/** How many folders the fallback walk reads at once. */
const WALK_CONCURRENCY = 24;

/** Never worth searching, and the two folders that make a walk slow. */
const ALWAYS_SKIPPED = new Set(['.git', 'node_modules']);

/**
 * Generated folders, skipped only by the fallback walk. In a repository .gitignore already
 * keeps them out, and there the user's own list is the better judge of what is generated.
 */
const GENERATED = new Set([
  '.cache',
  '.gradle',
  '.next',
  '.nuxt',
  '.output',
  '.turbo',
  '.venv',
  '__pycache__',
  'build',
  'coverage',
  'dist',
  'out',
  'Pods',
  'target',
  'vendor',
  'venv',
]);

function skipped(relative: string): boolean {
  return (
    relative.startsWith('node_modules/') ||
    relative.includes('/node_modules/') ||
    relative.startsWith('.git/')
  );
}

/** `git ls-files` in the folder, its paths split. Null when git fails or is not there. */
async function lsFiles(root: string, flags: string[]): Promise<string[] | null> {
  try {
    const { stdout } = await execFileAsync('git', ['-C', root, 'ls-files', '-z', ...flags], {
      timeout: GIT_TIMEOUT_MS,
      windowsHide: true,
      maxBuffer: GIT_MAX_BUFFER,
      encoding: 'utf-8',
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    return stdout.split('\0');
  } catch {
    return null;
  }
}

/**
 * Files .gitignore leaves out one by one, such as `.env` or `local.properties`. With
 * `--directory` git names a fully ignored folder (node_modules, dist, target) once, with a
 * trailing slash, instead of every file in it, so those entries are dropped and the call stays
 * cheap however much build output there is.
 */
async function ignoredFiles(root: string): Promise<string[]> {
  const listed = await lsFiles(root, [
    '--others',
    '--ignored',
    '--exclude-standard',
    '--directory',
  ]);
  return (listed ?? []).filter((path) => path !== '' && !path.endsWith('/'));
}

/**
 * The project's files from git, which already knows what is tracked and what .gitignore
 * leaves out. With `includeIgnored`, single ignored files come after the rest, so a cut at
 * MAX_INDEXED_FILES drops them first. Null when the folder is not a repository, or git is not
 * there to ask.
 */
async function gitFiles(root: string, includeIgnored: boolean): Promise<string[] | null> {
  const [listed, ignored] = await Promise.all([
    lsFiles(root, ['--cached', '--others', '--exclude-standard']),
    includeIgnored ? ignoredFiles(root) : [],
  ]);
  if (!listed) return null;
  // A file in a merge conflict is listed once per stage, so the paths need collapsing.
  const files = new Set<string>();
  for (const path of [...listed, ...ignored]) {
    if (!path || skipped(path)) continue;
    files.add(path);
    if (files.size > MAX_INDEXED_FILES) break;
  }
  return Array.from(files);
}

/** Reads one level of folders, collecting their files and returning the folders below them. */
async function readLevel(root: string, dirs: string[], files: string[]): Promise<string[]> {
  const next: string[] = [];
  for (let start = 0; start < dirs.length; start += WALK_CONCURRENCY) {
    const batch = dirs.slice(start, start + WALK_CONCURRENCY);
    const listings = await Promise.all(
      batch.map((relative) =>
        readdir(join(root, relative), { withFileTypes: true }).catch(() => []),
      ),
    );
    for (const [index, entries] of listings.entries()) {
      const parent = batch[index];
      for (const entry of entries) {
        const path = parent ? `${parent}/${entry.name}` : entry.name;
        // Links are left as files here, the way the tree lists them.
        if (!entry.isDirectory()) files.push(path);
        else if (!ALWAYS_SKIPPED.has(entry.name) && !GENERATED.has(entry.name)) next.push(path);
      }
    }
    if (files.length > MAX_INDEXED_FILES) return [];
  }
  return next;
}

/** Every file under the folder, for a project that git cannot list. */
async function walk(root: string): Promise<string[]> {
  const files: string[] = [];
  let level = [''];
  while (level.length > 0 && files.length <= MAX_INDEXED_FILES) {
    level = await readLevel(root, level, files);
  }
  return files;
}

/**
 * The project's files as paths relative to its folder, with forward slashes, for the
 * explorer's search box. Built in one pass so matching can then run in the renderer without
 * another trip per keystroke.
 *
 * `includeIgnored` adds the files .gitignore keeps out one by one, which is what a search box
 * wants: `.env` and `.env.production` are ignored in nearly every project, and they are among
 * the files people open most. Other callers (compose discovery, the symbol index) leave it off.
 */
export async function indexProjectFiles(
  folder: string,
  options: { includeIgnored?: boolean } = {},
): Promise<ExplorerFileIndex> {
  const root = resolve(folder);
  const files = (await gitFiles(root, options.includeIgnored === true)) ?? (await walk(root));
  return {
    root,
    files: files.length > MAX_INDEXED_FILES ? files.slice(0, MAX_INDEXED_FILES) : files,
    truncated: files.length > MAX_INDEXED_FILES,
  };
}
