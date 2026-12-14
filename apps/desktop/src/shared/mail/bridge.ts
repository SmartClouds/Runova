/** Runova Mail in the desktop app (E161): what the page and the main process say to each other. */

/** A mail server this computer is connected to. Nothing in it is a secret. */
export interface MailServerView {
  id: string;
  /** Its name without `https://`, or of the server it runs on while it has no address. */
  name: string;
  /** The address everybody opens their mail at, once it has one. */
  url: string | null;
  /** The saved server it runs on, when Runova knows it. */
  serverId: string | null;
  email: string;
  /** False once the sign-in is over, and the person has to sign in again. */
  signedIn: boolean;
}

export const MAIL_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
export type MailMethod = (typeof MAIL_METHODS)[number];

/** One request of the panel's screens. The main process adds the sign-in. */
export interface MailBridgeRequest {
  server: string;
  method: MailMethod;
  path: string;
  json?: unknown;
  /** The answer is a file, kept where the person says. */
  saveAs?: string;
}

/** A refusal is an answer too. Status 0 means that nothing answered. */
export interface MailBridgeAnswer {
  status: number;
  body: unknown;
}

export interface MailSignInInput {
  /** The server to sign in to again, or null for a new connection. */
  server: string | null;
  url: string;
  email: string;
  password: string;
  code?: string;
  recoveryCode?: string;
}

/** `needsCode` asks for the second factor. `field` says what is wrong with one of the inputs. */
export type MailSignInResult =
  | { ok: true; server: MailServerView }
  | { ok: false; needsCode?: true; field?: 'url' | 'email' | 'password' | 'code'; message: string };

export interface MailInstallInput {
  serverId: string;
  /** The mail server is reached at `mail.` before this name. Null leaves the address for later. */
  domain: string | null;
  displayName: string;
  email: string;
  password: string;
}

/** In the order they run. */
export const MAIL_INSTALL_STEPS = [
  'docker',
  'app',
  'start',
  'owner',
  'cloudflare',
  'address',
  'push',
] as const;
export type MailInstallStep = (typeof MAIL_INSTALL_STEPS)[number];

/** `later` is a step that is left to the guide, with the reason in `detail`. */
export type MailStepState = 'running' | 'done' | 'later' | 'failed';

export interface MailInstallEvent {
  serverId: string;
  step: MailInstallStep;
  state: MailStepState;
  detail: string | null;
}

export type MailInstallResult =
  | {
      ok: true;
      server: MailServerView /** Something is left for the guide. */;
      unfinished: boolean;
    }
  | { ok: false; step: MailInstallStep; field?: 'email' | 'password'; message: string };

export type MailUpdateStep = 'backup' | 'update' | 'back';

export interface MailUpdateEvent {
  server: string;
  step: MailUpdateStep;
}

export type MailUpdateResult = { ok: true; version: string } | { ok: false; message: string };
