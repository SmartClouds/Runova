import { ipcRenderer } from 'electron';
import { IPC } from '../shared/ipcChannels';
import type {
  MailBridgeAnswer,
  MailBridgeRequest,
  MailInstallEvent,
  MailInstallInput,
  MailInstallResult,
  MailServerView,
  MailSignInInput,
  MailSignInResult,
  MailUpdateEvent,
  MailUpdateResult,
} from '../shared/mail/bridge';

type Subscribe = <T>(channel: string, callback: (payload: T) => void) => () => void;

/** Runova Mail (E161). The sign-ins to the mail servers stay in main. */
export function createMail(subscribe: Subscribe) {
  return {
    /** Whether this build has a mail server to install. */
    canInstall: (): Promise<boolean> => ipcRenderer.invoke(IPC.mail.canInstall),
    servers: (): Promise<MailServerView[]> => ipcRenderer.invoke(IPC.mail.servers),
    request: (request: MailBridgeRequest): Promise<MailBridgeAnswer> =>
      ipcRenderer.invoke(IPC.mail.request, request),
    signIn: (input: MailSignInInput): Promise<MailSignInResult> =>
      ipcRenderer.invoke(IPC.mail.signIn, input),
    /** Forgets the server on this computer. The server itself stays as it is. */
    remove: (id: string): Promise<void> => ipcRenderer.invoke(IPC.mail.remove, id),
    install: (input: MailInstallInput): Promise<MailInstallResult> =>
      ipcRenderer.invoke(IPC.mail.install, input),
    update: (id: string): Promise<MailUpdateResult> => ipcRenderer.invoke(IPC.mail.update, id),
    onChanged: (callback: () => void): (() => void) => subscribe(IPC.mail.onChanged, callback),
    onInstall: (callback: (event: MailInstallEvent) => void): (() => void) =>
      subscribe(IPC.mail.onInstall, callback),
    onUpdate: (callback: (event: MailUpdateEvent) => void): (() => void) =>
      subscribe(IPC.mail.onUpdate, callback),
  };
}
