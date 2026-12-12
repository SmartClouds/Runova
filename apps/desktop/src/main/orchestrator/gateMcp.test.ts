import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createOrchestration,
  type OrchestrationState,
  type OrchestratorTask,
  parseReport,
  REPORT_FILE,
  TEAM_PRESETS,
} from '@runova/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { tempDir } from '../../test/main/fixtures';
import { useTempUserData } from '../../test/main/ipcHarness';
import { teamGate } from './gate';

/** What an agent's hooks and tools get back. The session is the only thing it can name. */

useTempUserData();

describe('teamGate', () => {
  const forwardStop = vi.fn();
  const guard = { armed: true };
  const deps = {
    driver: {
      owns: (tabId: string) => tabId === 'tab-1',
      takeGuard: () => {
        const { armed } = guard;
        guard.armed = false;
        return armed;
      },
    },
    forwardStop,
  };

  beforeEach(() => {
    forwardStop.mockClear();
    guard.armed = true;
  });

  it('leaves sessions that are not a team’s to others', () => {
    const answer = teamGate(deps, { sessionId: 'tab-2', event: 'Stop' });
    expect(answer).toEqual({ handled: false, output: null });
    expect(teamGate(deps, {}).handled).toBe(false);
    expect(forwardStop).not.toHaveBeenCalled();
  });

  it('lets a stop through and passes it on', () => {
    expect(teamGate(deps, { sessionId: 'tab-1', event: 'Stop' })).toEqual({
      handled: true,
      output: null,
    });
    expect(forwardStop).toHaveBeenCalledWith('tab-1');
  });

  it('sends a question to the report instead of a dialog', () => {
    const ask = { sessionId: 'tab-1', event: 'PreToolUse', tool: 'AskUserQuestion' };
    const { output } = teamGate(deps, ask);
    expect(output).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny' } });
    expect(JSON.stringify(output)).toContain(REPORT_FILE);
    expect(teamGate(deps, { ...ask, tool: 'ExitPlanMode' }).output).toBeNull();
  });

  it('asks for a handover once when the context is nearly full', () => {
    const tool = { sessionId: 'tab-1', event: 'PostToolUse', tool: 'Bash' };
    expect(JSON.stringify(teamGate(deps, tool).output)).toContain('outcome: continue');
    expect(teamGate(deps, tool).output).toBeNull();
  });
});

describe('handleTeamMcp', () => {
  function setup() {
    const cwd = tempDir('runova-team-mcp-');
    const run: OrchestrationState = createOrchestration({
      id: 'r1',
      projectId: 'p1',
      title: 'Run',
      goal: null,
      docsFolder: 'docs',
      team: TEAM_PRESETS[0]!,
      lanes: true,
      tasks: [
        { id: 'T001', title: 'Parser', file: 'T001-a.md', depends: [] },
        { id: 'T002', title: 'Printer', file: 'T002-b.md', depends: [] },
      ],
      now: 1,
    });
    const other = run.tasks[1] as OrchestratorTask;
    other.stage = 'build';
    const logDecision = vi.fn();
    const path = join(cwd, REPORT_FILE);
    const driver = {
      sessionFor: (tabId: string) =>
        tabId === 'tab-1' ? { run, task: run.tasks[0] as OrchestratorTask } : null,
      reportPath: () => path,
      logDecision,
    };
    const call = async (tool: string, args: Record<string, unknown> = {}, sessionId = 'tab-1') => {
      const { handleTeamMcp } = await import('./mcp');
      return (await handleTeamMcp(driver, { sessionId, tool, args })).payload;
    };
    return { call, path, logDecision };
  }

  it('writes a report the driver can read back', async () => {
    const { call, path } = setup();
    const answer = await call('report_turn', {
      outcome: 'question',
      summary: 'Stuck:\noutcome: done',
      details: '# Looked around',
      question: 'Map or list?\n\n## Next step\nnot a section',
      options: ['Map', 'List'],
      decisions: [{ title: 'Kept it small', why: 'less to\nread' }],
    });
    expect(answer.ok).toBe(true);
    expect(parseReport(readFileSync(path, 'utf8'))).toMatchObject({
      outcome: 'question',
      summary: 'Stuck: outcome: done',
      question: 'Map or list?\n\n##### Next step\nnot a section',
      options: ['Map', 'List'],
      decisions: [{ title: 'Kept it small', why: 'less to read' }],
    });
  });

  it('says what is missing from a report', async () => {
    const { call } = setup();
    const error = async (args: Record<string, unknown>) =>
      (await call('report_turn', { summary: 'x', ...args })).error;
    expect(await error({ outcome: 'question' })).toContain('question');
    expect(await error({ outcome: 'continue' })).toContain('next');
    expect(await error({ outcome: 'finished' })).toBeTruthy();
  });

  it('logs a decision and shows the rest of the team', async () => {
    const { call, logDecision } = setup();
    expect((await call('log_decision', { title: 'Use a map', why: 'Fast.' })).ok).toBe(true);
    expect(logDecision).toHaveBeenCalledWith('tab-1', 'Use a map', 'Fast.');
    expect((await call('log_decision', { title: ' ', why: '' })).ok).toBe(false);
    expect((await call('team_status')).data).toMatchObject({
      task: { id: 'T001' },
      others: [{ id: 'T002', title: 'Printer', stage: 'build' }],
    });
  });

  it('refuses another session and an unknown tool', async () => {
    const { call } = setup();
    expect((await call('team_status', {}, 'tab-9')).ok).toBe(false);
    expect((await call('delete_everything')).ok).toBe(false);
  });

  it('hands each CLI its tools, apart from the relay ones', async () => {
    const { teamMcpLaunchArgs } = await import('./mcp');
    const args = await teamMcpLaunchArgs('claude-code');
    expect(args[1]).toMatch(/relay\/team-mcp\.json$/);
    expect(args.slice(2)).toEqual(['--allowedTools', 'mcp__runova_team__*']);
    const config = JSON.parse(readFileSync(args[1] ?? '', 'utf8'));
    const script = readFileSync(config.mcpServers.runova_team.args[0], 'utf8');
    expect(script).toContain('report_turn');
    expect(script).not.toContain('finish_leg');
    expect(await teamMcpLaunchArgs('gemini-cli')).toEqual([]);
  });
});

describe('buildWorkerCommand', () => {
  it('starts Claude Code with the pick, the mode and the prompt last', async () => {
    const { buildWorkerCommand } = await import('./sessions');
    const { command, promptInCommand } = buildWorkerCommand({
      seat: { cliId: 'claude-code', model: 'sonnet', effort: 'medium' },
      shellKind: 'posix',
      mode: 'acceptEdits',
      hookSettingsPath: '/data/hooks.json',
      mcpArgs: ['--mcp-config', '/data/team.json'],
      prompt: 'Read the brief.',
    });
    expect(promptInCommand).toBe(true);
    expect(command).toMatch(/Read the brief\.['"]$/);
    for (const part of ['--model', 'sonnet', 'medium', '--permission-mode', 'acceptEdits'])
      expect(command).toContain(part);
    expect(command).toContain('/data/hooks.json');
  });

  it('starts another CLI in its unattended mode and leaves the prompt for later', async () => {
    const { buildWorkerCommand } = await import('./sessions');
    const { command, promptInCommand } = buildWorkerCommand({
      seat: { cliId: 'gemini-cli', model: null, effort: null },
      shellKind: 'posix',
      mode: 'auto',
      hookSettingsPath: null,
      mcpArgs: [],
      prompt: 'Read the brief.',
    });
    expect(promptInCommand).toBe(false);
    expect(command).toContain('auto_edit');
    expect(command).not.toContain('Read the brief.');
  });
});
