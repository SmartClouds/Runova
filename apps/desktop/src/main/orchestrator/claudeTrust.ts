import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const normal = (path: string): string => {
  const slashed = resolve(path).replaceAll('\\', '/').replace(/\/+$/, '');
  return process.platform === 'win32' ? slashed.toLowerCase() : slashed;
};

/**
 * Whether Claude Code was told to trust a project, which covers the worktrees of its repository.
 * In one it does not know, it asks before it takes a prompt, in every terminal. Only looked at
 * here: trusting a folder is for the user to do, in Claude Code. Null: there is no telling.
 */
export async function claudeTrusts(
  folder: string,
  home: string = process.env.CLAUDE_CONFIG_DIR || homedir(),
): Promise<boolean | null> {
  let projects: Record<string, { hasTrustDialogAccepted?: unknown } | null> | undefined;
  try {
    projects = JSON.parse(await readFile(join(home, '.claude.json'), 'utf8'))?.projects;
  } catch {
    return null;
  }
  if (!projects || typeof projects !== 'object') return null;
  const trusted = new Set(
    Object.entries(projects)
      .filter(([, project]) => project?.hasTrustDialogAccepted === true)
      .map(([path]) => normal(path)),
  );
  for (let at = resolve(folder); ; at = dirname(at)) {
    if (trusted.has(normal(at))) return true;
    if (dirname(at) === at) return false;
  }
}
