import type {
  MailInstallEvent,
  MailInstallInput,
  MailInstallResult,
  MailInstallStep,
} from '@shared/mail/bridge';
import { create } from 'zustand';

/**
 * An install of a mail server. It goes on in the main process when the page is left, so what it
 * says is kept here and the page picks it up again.
 */
export interface MailInstallRun {
  serverId: string;
  steps: Partial<Record<MailInstallStep, Pick<MailInstallEvent, 'state' | 'detail'>>>;
  status: 'running' | 'failed';
  /** Why it stopped, and at which of the fields that can be mended. */
  failure: { message: string; field?: 'email' | 'password' } | null;
}

interface MailInstallState {
  run: MailInstallRun | null;
  /**
   * Resolves with the result. `confirm` runs the call again after the password of the server was
   * asked for, and gives undefined when the person backs out.
   */
  install: (
    input: MailInstallInput,
    confirm: <T>(work: () => Promise<T>) => Promise<T | undefined>,
    words: (error: unknown) => string,
  ) => Promise<MailInstallResult | null>;
  clear: () => void;
}

export const useMailInstall = create<MailInstallState>((set, get) => ({
  run: null,
  clear: () => set({ run: null }),
  install: async (input, confirm, words) => {
    if (get().run?.status === 'running') return null;
    const { serverId } = input;
    const start = () => set({ run: { serverId, steps: {}, status: 'running', failure: null } });
    start();
    const stop = window.runova.mail.onInstall((event) =>
      set(({ run }) =>
        run && event.serverId === serverId
          ? {
              run: {
                ...run,
                steps: {
                  ...run.steps,
                  [event.step]: { state: event.state, detail: event.detail },
                },
              },
            }
          : {},
      ),
    );
    const fail = (failure: NonNullable<MailInstallRun['failure']>) =>
      set(({ run }) => ({ run: run && { ...run, status: 'failed', failure } }));
    try {
      const result = await confirm(() => {
        start();
        return window.runova.mail.install(input);
      });
      if (!result) set({ run: null });
      else if (result.ok) set({ run: null });
      else fail({ message: result.message, ...(result.field && { field: result.field }) });
      return result ?? null;
    } catch (error) {
      fail({ message: words(error) });
      return null;
    } finally {
      stop();
    }
  },
}));
