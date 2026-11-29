import type { ICoreHub } from '../../../shared/deploy/protocol/generated/TypedSignalR.Client/Runova.ServerCore.Contracts';

/** The hub calls the core's lockout guard judges, and so refuses when it sees no SSH connection. */
const GUARDED = new Set<string>([
  'previewFirewallChanges',
  'applyFirewallChanges',
  'previewOriginLock',
  'applyOriginLock',
  'previewCloudflareTunnelPorts',
  'closeCloudflareTunnelPorts',
  'previewTunnelSsh',
  'applyTunnelSsh',
  'previewCloudflareTunnelOff',
  'turnOffCloudflareTunnel',
]);

/** The core's words (FirewallManager.PrepareAsync) for a change that came over no SSH connection. */
export const NO_SSH_SEEN =
  'This change would cut this computer off from SSH. The core could not tell which SSH connection this change came over, so it cannot be sure the confirmation comes over a new one. To apply it anyway, type "apply without the ssh check".';

/**
 * The hub as the core answers a call that came through the core domain (from nginx) or direct
 * TLS: it sees no SSH connection behind it, so its lockout guard refuses every firewall change.
 * The fakes do not model the SSH peer, so tests wrap the lasting link in this to catch a guarded
 * change sent over it.
 */
export function overCoreDomain(hub: ICoreHub): ICoreHub {
  return new Proxy(hub, {
    get(target, key) {
      if (typeof key === 'string' && GUARDED.has(key)) {
        return async () => Promise.reject(new Error(NO_SSH_SEEN));
      }
      const value = Reflect.get(target, key) as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
