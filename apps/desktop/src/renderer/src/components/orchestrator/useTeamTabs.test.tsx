import { act, waitFor } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { renderHookWithProviders } from '../../../../test/renderer/renderWithProviders';
import { useTeamTabs } from './useTeamTabs';

const tab = (tabId: string) => ({
  runId: 'run1',
  projectId: 'p1',
  tabId,
  cliId: 'claude-code',
  title: 'T001 Sonnet 1',
  runLabel: 'Sonnet 1 on T001',
  cwd: 'E:/work/T001',
});
const tabs = () => Object.keys(useWorkspaceStore.getState().workspaces.p1?.tabs ?? {});

beforeEach(() => {
  useWorkspaceStore.setState({ workspaces: {}, railProjectIds: [], activeProjectId: null });
});

it('opens a tab for each agent, once, and closes it when its work is over', async () => {
  const { bridge } = renderHookWithProviders(() => useTeamTabs(), {
    bridge: { 'orchestrator.tabs': [tab('a')] },
  });
  await waitFor(() => expect(tabs()).toEqual(['a']));
  act(() => {
    bridge.$emit('orchestrator.onTab', tab('a'));
    bridge.$emit('orchestrator.onTab', tab('b'));
  });
  expect(tabs()).toEqual(['a', 'b']);
  act(() => {
    bridge.$emit('orchestrator.onCloseTab', { projectId: 'p1', tabId: 'a' });
    bridge.$emit('orchestrator.onCloseTab', { projectId: 'p1', tabId: 'gone' });
  });
  expect(tabs()).toEqual(['b']);
});
