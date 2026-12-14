import type { IpcMainInvokeEvent } from 'electron';
import { IPC } from '../../shared/ipcChannels';
import type {
  MailBridgeAnswer,
  MailInstallInput,
  MailInstallResult,
  MailServerView,
  MailSignInInput,
  MailSignInResult,
  MailUpdateResult,
} from '../../shared/mail/bridge';
import type { MailConnections } from '../mail/connections';
import type { MailInstaller } from '../mail/installer';
import type { DeployIpcRegistry } from './deploy';

/**
 * Runova Mail (E161): the page asks here, and only the main window's own frame is answered. What it
 * says is checked before anything is done with it.
 */

export interface MailHandlerDeps {
  ipc: DeployIpcRegistry;
  guard: (event: IpcMainInvokeEvent) => boolean;
  connections: Pick<MailConnections, 'list' | 'request' | 'signIn' | 'remove'>;
  installer: Pick<MailInstaller, 'install' | 'update'>;
  canInstall: () => boolean;
}

const DOMAIN = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/;

const object = (value: unknown): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error('That is not a request of the Mail page.');
  return value as Record<string, unknown>;
};

const text = (value: unknown, name: string, max = 400): string => {
  if (typeof value !== 'string' || value.length > max)
    throw new Error(`The ${name} cannot be read.`);
  return value;
};

const id = (value: unknown, name: string): string => {
  const given = text(value, name, 100);
  if (!given) throw new Error(`The ${name} is missing.`);
  return given;
};

const optional = (value: unknown, name: string): string | undefined =>
  value === undefined || value === '' ? undefined : text(value, name);

export function readSignIn(value: unknown): MailSignInInput {
  const input = object(value);
  const code = optional(input.code, 'code');
  const recoveryCode = optional(input.recoveryCode, 'recovery code');
  return {
    server: input.server === null ? null : id(input.server, 'mail server'),
    url: text(input.url, 'address'),
    email: text(input.email, 'email address'),
    password: text(input.password, 'password', 2000),
    ...(code && { code }),
    ...(recoveryCode && { recoveryCode }),
  };
}

export function readInstall(value: unknown): MailInstallInput {
  const input = object(value);
  const domain = input.domain === null ? null : text(input.domain, 'domain').toLowerCase();
  if (domain !== null && !DOMAIN.test(domain)) throw new Error('That is not a domain.');
  return {
    serverId: id(input.serverId, 'server'),
    domain,
    displayName: text(input.displayName, 'name'),
    email: text(input.email, 'email address'),
    password: text(input.password, 'password', 2000),
  };
}

export function registerMailHandlers(deps: MailHandlerDeps): void {
  const handle = <T>(channel: string, work: (input: unknown) => T | Promise<T>): void => {
    deps.ipc.handle(channel, (event, input: unknown) => {
      if (!deps.guard(event)) throw new Error('Not allowed from here.');
      return work(input);
    });
  };
  handle(IPC.mail.canInstall, (): boolean => deps.canInstall());
  handle(IPC.mail.servers, (): Promise<MailServerView[]> => deps.connections.list());
  handle(IPC.mail.request, (input): Promise<MailBridgeAnswer> => deps.connections.request(input));
  handle(
    IPC.mail.signIn,
    async (input): Promise<MailSignInResult> => deps.connections.signIn(readSignIn(input)),
  );
  handle(
    IPC.mail.remove,
    async (input): Promise<void> => deps.connections.remove(id(input, 'mail server')),
  );
  handle(
    IPC.mail.install,
    async (input): Promise<MailInstallResult> => deps.installer.install(readInstall(input)),
  );
  handle(
    IPC.mail.update,
    async (input): Promise<MailUpdateResult> => deps.installer.update(id(input, 'mail server')),
  );
}
