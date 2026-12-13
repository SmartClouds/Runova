import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { suggestRunCommands, tasksFolderRelPath } from '@runova/core';
import type { OrchestratorPreparation } from '../../shared/orchestratorTypes';
import { currentBranch, gitOrNull } from '../git/plumbing';
import { copyFiles, listCopyCandidates } from '../git/worktrees';
import { relaySettings } from '../relay/store';
import { store } from '../store';
import { workspaceSnapshot } from '../tests/discovery';
import { findProjectScope } from '../worktrees/resolve';
import { claudeTrusts } from './claudeTrust';
import { lanesBlocker } from './lanes';
import { runCommandLine } from './runCommand';

/** What a run needs to know about a project before it starts, and what a new worktree needs. */

const SETUP_TIMEOUT_MS = 30 * 60_000;

async function requireProject(projectId: string) {
  const project = await findProjectScope(projectId);
  if (!project) throw new Error('That project is no longer in Runova.');
  return project;
}

/** For the start dialog: can tasks have worktrees, what would not be in them, which commands. */
export async function prepareRun(projectId: string): Promise<OrchestratorPreparation> {
  const project = await requireProject(projectId);
  const folder = project.folderPath;
  const [blocker, settings, snapshot, trusted] = await Promise.all([
    lanesBlocker(folder),
    relaySettings(projectId),
    workspaceSnapshot(folder),
    claudeTrusts(folder),
  ]);
  const suggested = suggestRunCommands(snapshot, { windows: process.platform === 'win32' });
  const plan = `${tasksFolderRelPath(settings.docsFolder)}/`;
  const changed = blocker
    ? ''
    : ((await gitOrNull(folder, ['status', '--porcelain', '-z', '--no-renames', '--', '.'])) ?? '');
  const prefix = blocker ? '' : ((await gitOrNull(folder, ['rev-parse', '--show-prefix'])) ?? '');
  return {
    worktreesBlocker: blocker,
    branch: blocker ? null : (await currentBranch(folder)) || null,
    // The task files are read from the project itself, so those need no commit.
    uncommitted: changed
      .split('\0')
      .filter(Boolean)
      .map((line) => line.slice(3))
      .filter((file) => !file.startsWith(`${prefix.trim()}${plan}`)),
    claudeTrusts: trusted,
    commands: {
      test: suggested.test,
      setup: project.worktreeSetup?.command.trim() || suggested.setup,
    },
  };
}

/** Makes a fresh worktree ready: the project's local files first, then its setup command. */
export async function setUpWorktree(
  projectId: string,
  cwd: string,
  command: string | null,
  signal: AbortSignal,
): Promise<void> {
  const project = await requireProject(projectId);
  const globs = project.worktreeSetup?.copyGlobs ?? (await store.getSettings()).worktrees.copyGlobs;
  const files = await listCopyCandidates(project.folderPath, globs);
  // The team's folder may be a part of the repository, and so is its worktree.
  await copyFiles(project.folderPath, cwd, files);
  if (!command || signal.aborted) return;
  const run = await runCommandLine(command, cwd, { timeoutMs: SETUP_TIMEOUT_MS, signal });
  if (run.cancelled || run.code === 0) return;
  const why = run.timedOut ? 'It took longer than 30 minutes.' : `Exit code ${run.code}.`;
  throw new Error(
    `The setup command did not work.\n$ ${command}\n${run.output.slice(-4_000)}\n${why}`,
  );
}

/** The docs a task names, and the plan, as far as they are in the folder the agent works in. */
export function docsFor(cwd: string, docsFolder: string, specs: readonly string[]): string[] {
  const plan = `${tasksFolderRelPath(docsFolder)}/PLAN.md`;
  return [...new Set([...specs, plan])].filter(
    (path) => !path.includes('..') && existsSync(join(cwd, path)),
  );
}
