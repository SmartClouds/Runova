import { create } from 'zustand';

/**
 * The GitLab dialogs any view can ask for: connecting a server (or giving it a new token) and
 * unlocking the passkey its token is sealed with. They live in the shell (GitlabDialogs.tsx), so
 * a panel that offers "Connect" does not have to carry the dialog along.
 */
interface GitlabDialogsState {
  /** Open when set. `server` is the address to start from, when a project already names one. */
  connect: { server?: string } | null;
  unlock: boolean;
}

export const useGitlabDialogs = create<GitlabDialogsState>(() => ({
  connect: null,
  unlock: false,
}));

export function openConnectGitlab(options: { server?: string } = {}): void {
  useGitlabDialogs.setState({ connect: options });
}

export function openGitlabUnlock(): void {
  useGitlabDialogs.setState({ unlock: true });
}
