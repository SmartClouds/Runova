import { ManageError, type ManageMethods } from './session';

export interface ManageCliDeps {
  /** The AI CLIs on this computer, in the order Runova lists them. */
  installed(): Promise<{ id: string; name: string }[]>;
  /** The CLI the project uses, or the one from Settings. */
  defaultFor(projectId: string): Promise<string | null>;
  /** Starts a CLI in the project's folder with nothing sent to it, and a tab on the desktop. */
  start(projectId: string, cliId: string): Promise<{ sessionId: string; title: string }>;
}

const MAX_ID = 128;

function idOf(params: unknown, name: string, say: string): string {
  const value = (params as Record<string, unknown> | null | undefined)?.[name];
  if (typeof value !== 'string' || value.trim() === '' || value.length > MAX_ID) {
    throw new ManageError('bad-params', say);
  }
  return value;
}

/** Opening a new CLI in a project from the phone. */
export function cliMethods(deps: ManageCliDeps): ManageMethods['calls'] {
  const project = (params: unknown) => idOf(params, 'projectId', 'Say which project.');
  return {
    'clis.choices': async (params) => {
      const projectId = project(params);
      const [installed, usual] = await Promise.all([deps.installed(), deps.defaultFor(projectId)]);
      return installed
        .map(({ id, name }) => ({ id, name, isDefault: id === usual }))
        .sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
    },

    'clis.start': async (params) => {
      const projectId = project(params);
      const cliId = idOf(params, 'cliId', 'Say which CLI.');
      try {
        return await deps.start(projectId, cliId);
      } catch (error) {
        throw new ManageError('failed', error instanceof Error ? error.message : String(error));
      }
    },
  };
}
