import {
  type AgentTeam,
  DEFAULT_ORCHESTRATOR_OPTIONS,
  type OrchestratorOptions,
  plural,
} from '@runova/core';
import type { OrchestratorPreparation, OrchestratorProjectSettings } from './orchestratorTypes';

/** What starting a team begins with, the same in the window and on the phone. */

/** The last choices for a project. Until the user settled on commands, what it has is suggested. */
export function startOptions(
  settings: Pick<OrchestratorProjectSettings, 'options' | 'commandsChosen'>,
  preparation: Pick<OrchestratorPreparation, 'commands'>,
): OrchestratorOptions {
  const { test, setup } = preparation.commands;
  return {
    ...DEFAULT_ORCHESTRATOR_OPTIONS,
    ...settings.options,
    ...(settings.commandsChosen ? {} : { testCommand: test, setupCommand: setup }),
  };
}

/** What to know before this team starts here. `lanes`: each task gets a worktree of its own. */
export function startNotes(
  preparation: Pick<OrchestratorPreparation, 'uncommitted' | 'claudeTrusts'>,
  team: Pick<AgentTeam, 'members'>,
  lanes: boolean,
): string[] {
  const notes: string[] = [];
  const { uncommitted } = preparation;
  if (lanes && uncommitted.length > 0) {
    const more = uncommitted.length > 3 ? ` and ${uncommitted.length - 3} more` : '';
    const names = `${uncommitted.slice(0, 3).join(', ')}${more}`;
    notes.push(
      `The team starts from your last commit, so it does not see ${plural(uncommitted.length, 'changed file')} (${names}). Commit first if it should.`,
    );
  }
  const inTerminal = team.members.some(
    (member) => member.cliId === 'claude-code' && member.duties.some((duty) => duty !== 'review'),
  );
  if (preparation.claudeTrusts === false && inTerminal) {
    notes.push(
      "Claude Code has not been told to trust this project, so each agent stops at that question first. Open Claude Code here once and say yes, or answer it in the agents' terminals.",
    );
  }
  return notes;
}
