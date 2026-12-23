import { CLI_REGISTRY } from '@runova/core';
import { launchPromptAgent } from '../../agents/promptLaunch';
import { detectAllClis, peekDetectedClis } from '../../ipc/cliDetection';
import { store } from '../../store';
import type { ManageCliDeps } from './cliMethods';

export const liveClis: ManageCliDeps = {
  installed: async () => {
    // A sweep takes seconds, so the last one answers and a new one, when due, is for next time.
    const sweep = detectAllClis(false);
    const last = peekDetectedClis();
    if (last) sweep.catch(() => undefined);
    const found = new Set((last ?? (await sweep)).filter((c) => c.installed).map((c) => c.id));
    return CLI_REGISTRY.filter((cli) => found.has(cli.id)).map(({ id, name }) => ({ id, name }));
  },
  defaultFor: async (projectId) => {
    const [projects, settings] = await Promise.all([store.getProjects(), store.getSettings()]);
    const project = projects.find((one) => one.id === projectId);
    return project?.cliId ?? settings.defaultCliId ?? null;
  },
  start: (projectId, cliId) =>
    launchPromptAgent({ projectId, prompt: null, cliId, origin: 'from phone' }),
};
