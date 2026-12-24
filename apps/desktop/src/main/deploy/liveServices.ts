import type { CloudflareEmailGateOps } from './cloudflare/emailGate';
import type { CloudflareGeolocation } from './cloudflare/geolocation';
import type { CloudflareServerOps } from './cloudflare/serverOps';
import type { CloudflareService } from './cloudflare/service';
import type { CloudflareTunnelOps } from './cloudflare/tunnel';
import type { DeployDocker } from './docker';
import type { DeployFirewall } from './firewall';
import type { SecureAccess } from './secureAccess/service';
import type { ServerBackups } from './serverBackups/service';
import type { DeployService } from './service';
import type { DeploySites } from './sites/deploySites';
import type { DeploySshGuard } from './sshGuard/service';
import type { DeployStacks } from './stacks/service';
import type { DeploySystem } from './system';
import type { DeployTraffic } from './traffic/service';
import type { WordPressProjectService } from './wordpress/projectService';

/**
 * The Deploy services the app runs on, kept once the wiring has made them, so the AI access tools
 * call the very same instances the IPC handlers call rather than making their own. Nothing here
 * holds a secret of its own; each service keeps its secrets sealed as before.
 */

export interface LiveDeployServices {
  deploy: DeployService;
  stacks: DeployStacks;
  sites: DeploySites;
  docker: DeployDocker;
  cloudflare: CloudflareService;
  /** Only once a server core is wired; a phone asks for it on the Access tab (E100). */
  cloudflareEmailGate: CloudflareEmailGateOps;
  /** DNS tokens and the origin lock on a server, for a phone (E101, E102). */
  cloudflareServer: CloudflareServerOps;
  cloudflareTunnel: CloudflareTunnelOps;
  /** The domain, the tunnel and the firewall in one (E186), for a phone as well (E187). */
  secureAccess: SecureAccess;
  /** Cloudflare's visitor location for a server's sites, for the traffic report (E109). */
  cloudflareGeolocation: CloudflareGeolocation;
  /** Website traffic and attacks (E109, E110), for the phone as well (E111). */
  traffic: DeployTraffic;
  /** Wrong SSH passwords and the blocks at the firewall (T031), for the phone as well. */
  sshGuard: DeploySshGuard;
  wordpress: WordPressProjectService;
  system: DeploySystem;
  firewall: DeployFirewall;
  backups: ServerBackups;
}

const live: Partial<LiveDeployServices> = {};

export function setLiveDeployServices(services: Partial<LiveDeployServices>): void {
  Object.assign(live, services);
}

export function liveDeployService<K extends keyof LiveDeployServices>(
  key: K,
): LiveDeployServices[K] {
  const service = live[key];
  if (!service) throw new Error('Deploy has not started yet. Try again in a moment.');
  return service as LiveDeployServices[K];
}
