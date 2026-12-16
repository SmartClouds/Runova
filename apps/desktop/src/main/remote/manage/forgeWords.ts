import { type ForgeKind, serverHost } from '@runova/core';
import type { ForgeFields } from '../../../shared/apiTypes';

/**
 * What the phone hears about the host a project is on (E137): which one, so it can use that
 * host's words, and what stops the computer from asking a GitLab server, so it never blames gh
 * for a GitLab project.
 */

type Hosted = ForgeFields & {
  authenticated: boolean;
  github?: { owner: string; repo: string } | null;
  error?: string;
};

export function hostKindOf(status: Hosted): ForgeKind | null {
  return status.forge?.kind ?? (status.github ? 'github' : null);
}

/** Null when nothing about the GitLab connection is in the way. */
export function hostProblemOf(status: Hosted): string | null {
  if (status.unknownServer) {
    const host = serverHost(status.unknownServer);
    return `Is ${host} a GitLab server? Connect it in Runova on your computer to work with it from here.`;
  }
  if (status.forge?.kind !== 'gitlab' || status.authenticated) return null;
  const { host } = status.forge;
  switch (status.access) {
    case 'locked':
      return 'The GitLab token on your computer is locked. Enter the Servers passkey there.';
    case 'token':
      return `${host} needs a new token. Replace it in Runova on your computer.`;
    default:
      return `Connect ${host} in Runova on your computer to work with it from here.`;
  }
}
