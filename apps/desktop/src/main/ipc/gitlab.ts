import { cloneAddressHome, forgeRefOf, type RemoteHome } from '@runova/core';
import { ipcMain } from 'electron';
import { z } from 'zod';
import type {
  CreateGithubRepoResult,
  GithubRepoLookup,
  ProjectForgeHome,
} from '../../shared/apiTypes';
import type { GitlabNamespace } from '../../shared/gitlabTypes';
import { IPC } from '../../shared/ipcChannels';
import { knownServers, whereIs } from '../forge/resolve';
import { gitlabGitCredentials } from '../git/gitlabCredentials';
import { setNetworkCredentials } from '../git/networkCredentials';
import { createGitlabProject, listGitlabNamespaces, lookupGitlabProject } from '../gitlab/projects';
import { getGitlabRecogniser } from '../gitlab/recognise';
import { type GitlabService, getGitlabService } from '../gitlab/service';
import { gitlabSealedKeys, gitlabServers } from '../gitlab/store';
import { onVaultUnlocked, registerSealedSecretStore } from '../ssh/vault';
import { findProjectScope } from '../worktrees/resolve';
import { broadcastToWindows } from './send';

/** GitLab connections, and publishing a project to one of them (E137). */

const id = z.string().min(1).max(128);

const tokenSchema = z.object({
  server: z.string().min(1).max(2048),
  token: z.string().min(1).max(4096),
  acceptInsecure: z.boolean().optional(),
});

const lookupSchema = z.object({
  connectionId: id,
  namespace: z.string().min(1).max(1024),
  name: z.string().max(255),
});

const createSchema = lookupSchema.extend({
  visibility: z.enum(['private', 'internal', 'public']),
  description: z.string().max(2000).optional(),
});

const addressSchema = z.string().max(2048);

/** Where an address someone typed leads, asking an unknown host whether it runs GitLab. */
async function homeOfAddress(address: string): Promise<RemoteHome> {
  const home = cloneAddressHome(address, await knownServers());
  if (home.kind !== 'unknown') return home;
  if (!(await getGitlabRecogniser().isGitlab(home.baseUrl, home.path))) return home;
  return cloneAddressHome(address, await knownServers());
}

function parse<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  throw new Error(`That GitLab ${what} is not valid.`);
}

export function registerGitlabHandlers(options: { service?: GitlabService } = {}): void {
  const service = options.service ?? getGitlabService();
  const changed = (): void => broadcastToWindows(IPC.gitlab.onChanged);

  registerSealedSecretStore(gitlabSealedKeys);
  // A locked connection can answer now, so every open view of it reads again.
  onVaultUnlocked(changed);
  // From here on git can sign in to a connected server, see git/networkCredentials.ts.
  setNetworkCredentials(
    gitlabGitCredentials({ servers: gitlabServers, tokenFor: (url) => service.tokenFor(url) }),
  );

  ipcMain.handle(IPC.gitlab.checkToken, (_event, value: unknown) =>
    service.checkToken(parse(tokenSchema, value, 'token check')),
  );

  ipcMain.handle(IPC.gitlab.connect, async (_event, value: unknown) => {
    const saved = await service.connect(parse(tokenSchema, value, 'connection'));
    changed();
    return saved;
  });

  ipcMain.handle(IPC.gitlab.list, () => service.list());

  ipcMain.handle(IPC.gitlab.remove, async (_event, value: unknown) => {
    await service.remove(parse(id, value, 'connection id'));
    changed();
  });

  ipcMain.handle(
    IPC.gitlab.namespaces,
    async (_event, value: unknown): Promise<GitlabNamespace[]> =>
      listGitlabNamespaces(await service.clientById(parse(id, value, 'connection id'))),
  );

  ipcMain.handle(
    IPC.gitlab.lookupProject,
    async (_event, value: unknown): Promise<GithubRepoLookup> => {
      const input = parse(lookupSchema, value, 'project');
      try {
        return await lookupGitlabProject(await service.clientById(input.connectionId), input);
      } catch (error) {
        return { ok: false, exists: false, error: (error as Error).message };
      }
    },
  );

  ipcMain.handle(IPC.gitlab.whereIs, (_event, value: unknown) =>
    homeOfAddress(parse(addressSchema, value, 'address')),
  );

  ipcMain.handle(
    IPC.gitlab.projectHost,
    async (_event, value: unknown): Promise<ProjectForgeHome> => {
      const project = await findProjectScope(parse(id, value, 'project id'));
      if (!project) return { forge: null };
      const home = await whereIs(project.folderPath);
      if (home.kind === 'github' || home.kind === 'gitlab') return { forge: forgeRefOf(home.repo) };
      return home.kind === 'unknown'
        ? { forge: null, unknownServer: home.baseUrl }
        : { forge: null };
    },
  );

  ipcMain.handle(
    IPC.gitlab.createProject,
    async (_event, value: unknown): Promise<CreateGithubRepoResult> => {
      const input = parse(createSchema, value, 'project');
      try {
        const client = await service.clientById(input.connectionId);
        return { ok: true, repo: await createGitlabProject(client, input) };
      } catch (error) {
        return { ok: false, error: (error as Error).message };
      }
    },
  );
}
