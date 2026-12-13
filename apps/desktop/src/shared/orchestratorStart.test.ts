import { type AgentTeam, DEFAULT_ORCHESTRATOR_OPTIONS, TEAM_PRESETS } from '@runova/core';
import { describe, expect, it } from 'vitest';
import { startNotes, startOptions } from './orchestratorStart';
import type { OrchestratorPreparation, OrchestratorProjectSettings } from './orchestratorTypes';

const team = TEAM_PRESETS[0] as AgentTeam;
const settings = (commandsChosen = true): OrchestratorProjectSettings => ({
  teamId: null,
  worktrees: true,
  options: { ...DEFAULT_ORCHESTRATOR_OPTIONS, testCommand: 'mine', setupCommand: null },
  commandsChosen,
});
const preparation = (patch: Partial<OrchestratorPreparation> = {}): OrchestratorPreparation => ({
  worktreesBlocker: null,
  branch: 'main',
  uncommitted: [],
  claudeTrusts: true,
  commands: { test: 'pnpm test', setup: 'pnpm install' },
  ...patch,
});

describe('startOptions', () => {
  it('keeps the commands the user settled on, even when that is none', () => {
    expect(startOptions(settings(), preparation())).toMatchObject({
      testCommand: 'mine',
      setupCommand: null,
    });
  });

  it('suggests what the project has until the user chose', () => {
    expect(startOptions(settings(false), preparation())).toMatchObject({
      testCommand: 'pnpm test',
      setupCommand: 'pnpm install',
    });
  });
});

describe('startNotes', () => {
  it('has nothing to say about a project that is ready', () => {
    expect(startNotes(preparation(), team, true)).toEqual([]);
  });

  it('warns about work a worktree would not have, only when there are worktrees', () => {
    const changed = preparation({ uncommitted: ['a.ts', 'b.ts', 'c.ts', 'd.ts'] });
    expect(startNotes(changed, team, true)).toEqual([
      'The team starts from your last commit, so it does not see 4 changed files (a.ts, b.ts, c.ts and 1 more). Commit first if it should.',
    ]);
    expect(startNotes(changed, team, false)).toEqual([]);
  });

  it('warns that Claude Code asks about the folder, only when its agents sit in a terminal', () => {
    const unknown = preparation({ claudeTrusts: false });
    expect(startNotes(unknown, team, true)[0]).toContain('has not been told to trust');
    expect(startNotes(preparation({ claudeTrusts: null }), team, true)).toEqual([]);
    const codex = {
      ...team,
      members: team.members.map((member) => ({ ...member, cliId: 'codex-cli' })),
    };
    expect(startNotes(unknown, codex, true)).toEqual([]);
  });
});
