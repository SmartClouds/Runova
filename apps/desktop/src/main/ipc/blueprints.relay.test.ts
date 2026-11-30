import type { ProjectBlueprint } from '@runova/core';
import { describe, expect, it } from 'vitest';
import { IPC } from '../../shared/ipcChannels';
import { invoke, loadIpc, useTempUserData } from '../../test/main/ipcHarness';

const data = useTempUserData();

async function register(): Promise<void> {
  data.writeData('projects.json', [{ id: 'p1', name: 'Apollo', folderPath: data.dir }]);
  await loadIpc(
    () => import('./blueprints'),
    (module) => module.registerBlueprintHandlers(),
  );
}

describe('blueprints:setRelay', () => {
  it('starts with the Relay split off at the default budget', async () => {
    await register();
    const blueprint = await invoke<ProjectBlueprint>(IPC.blueprints.get, 'p1');
    expect(blueprint.relay).toEqual({ enabled: false, budgetTokens: 200_000 });
  });

  it('saves the switch and the budget', async () => {
    await register();
    const saved = await invoke<ProjectBlueprint>(IPC.blueprints.setRelay, 'p1', {
      enabled: true,
      budgetTokens: 400_000,
    });
    expect(saved.relay).toEqual({ enabled: true, budgetTokens: 400_000 });
    const again = await invoke<ProjectBlueprint>(IPC.blueprints.get, 'p1');
    expect(again.relay).toEqual({ enabled: true, budgetTokens: 400_000 });
  });

  it('saves the over-budget options with the budget', async () => {
    await register();
    const saved = await invoke<ProjectBlueprint>(IPC.blueprints.setRelay, 'p1', {
      enabled: true,
      budgetTokens: 200_000,
      keepRolling: true,
      runPastBudget: false,
    });
    expect(saved.relay).toEqual({
      enabled: true,
      budgetTokens: 200_000,
      keepRolling: true,
      runPastBudget: false,
    });
    await expect(
      invoke(IPC.blueprints.setRelay, 'p1', {
        enabled: true,
        budgetTokens: 200_000,
        keepRolling: 'yes',
      }),
    ).rejects.toThrow();
  });

  it('keeps the plan mode and over-budget options on every later read', async () => {
    await register();
    const relay = {
      enabled: true,
      budgetTokens: 200_000,
      mode: 'plan',
      keepRolling: true,
      runPastBudget: true,
    };
    await invoke<ProjectBlueprint>(IPC.blueprints.setRelay, 'p1', relay);
    // Generating writes the final prompt, which reads the blueprint back and saves it again.
    await invoke<ProjectBlueprint>(IPC.blueprints.setFinalPrompt, 'p1', '# Plan');
    const again = await invoke<ProjectBlueprint>(IPC.blueprints.get, 'p1');
    expect(again.relay).toEqual(relay);
  });

  it('refuses a value that is not a Relay setting', async () => {
    await register();
    await expect(
      invoke(IPC.blueprints.setRelay, 'p1', { enabled: 'yes', budgetTokens: 400_000 }),
    ).rejects.toThrow();
    await expect(
      invoke(IPC.blueprints.setRelay, 'p1', { enabled: true, budgetTokens: 5 }),
    ).rejects.toThrow();
  });
});
