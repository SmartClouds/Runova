import type { OrchestratorTabEvent } from '@shared/orchestratorTypes';
import { useEffect } from 'react';
import { useWorkspaceStore } from '@/stores/workspaceStore';

/**
 * Shows each agent of a team as a tab of its project's workspace. Main starts the sessions, so
 * they run even when nobody looks at the project. Mounted once, in the workspace host.
 */
export function useTeamTabs(): void {
  useEffect(() => {
    const { orchestrator } = window.runova;
    const add = (event: OrchestratorTabEvent): void =>
      useWorkspaceStore.getState().addRelayLegTab(event.projectId, {
        id: event.tabId,
        title: event.title,
        cliId: event.cliId,
        cwd: event.cwd,
        runLabel: event.runLabel,
      });
    const offTab = orchestrator.onTab(add);
    const offClose = orchestrator.onCloseTab(({ projectId, tabId }) => {
      const store = useWorkspaceStore.getState();
      if (store.workspaces[projectId]?.tabs[tabId]) store.closeTab(projectId, tabId);
    });
    // Agents that started while this window was reloading.
    void orchestrator
      .tabs()
      .then((tabs) => tabs.forEach(add))
      .catch(() => undefined);
    return () => {
      offTab();
      offClose();
    };
  }, []);
}
