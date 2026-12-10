import type { SiteFirewallExclusion } from './protocol/generated/Runova.ServerCore.Contracts';

/**
 * A site's firewall exclusions (T041) as people and the core see them: the sentence the editor
 * shows, and the ModSecurity rule the core writes for it, so "Allow this here" can preview exactly
 * what will be saved. The rule text mirrors `NginxRenderer.RenderFirewall`, and the path check
 * mirrors `NginxValidator.FirewallPathProblem`; the core checks again either way.
 */

/** The first id of a site's own rules; the exclusions follow it in order. */
const FIRST_RULE_ID = 1000;
export const MAX_EXCLUSION_PATH = 200;
export const MAX_EXCLUSIONS = 100;
const PLAIN = /^\/[A-Za-z0-9/\-._~!*()+,=@:]*$/;

export function exclusionWords(exclusion: SiteFirewallExclusion): string {
  const { ruleId, path } = exclusion;
  if (ruleId !== undefined && path !== undefined) {
    return `Rule ${ruleId} no longer checks requests under ${path}.`;
  }
  if (ruleId !== undefined) return `Rule ${ruleId} no longer checks any request to this site.`;
  return `No rule checks requests under ${path}.`;
}

/** The comment and rule the core writes for the exclusion at `index` of the site's list. */
export function exclusionPreview(exclusion: SiteFirewallExclusion, index: number): string {
  const actions = `id:${FIRST_RULE_ID + index + 1},phase:1,pass,nolog,t:none,`;
  const { ruleId, path } = exclusion;
  if (ruleId !== undefined && path !== undefined) {
    return [
      `# Rule ${ruleId} does not check requests under ${path}.`,
      `SecRule REQUEST_FILENAME "@beginsWith ${path}" "${actions}ctl:ruleRemoveById=${ruleId}"`,
    ].join('\n');
  }
  if (ruleId !== undefined) {
    return [
      `# Rule ${ruleId} does not check this site.`,
      `SecAction "${actions}ctl:ruleRemoveById=${ruleId}"`,
    ].join('\n');
  }
  return [
    `# Nothing under ${path} is checked.`,
    `SecRule REQUEST_FILENAME "@beginsWith ${path}" "${actions}ctl:ruleEngine=Off"`,
  ].join('\n');
}

/** Null for a plain absolute path the firewall can match by its start; otherwise why not. */
export function exclusionPathProblem(path: string): string | null {
  if (path.length > MAX_EXCLUSION_PATH) {
    return `A path is at most ${MAX_EXCLUSION_PATH} characters.`;
  }
  const parts = path.split('/').slice(1);
  const plain =
    PLAIN.test(path) &&
    parts.every(
      (part, index) =>
        part !== '.' && part !== '..' && (part.length > 0 || index === parts.length - 1),
    );
  return plain
    ? null
    : 'A path starts with / and holds only letters, digits and / - . _ ~ ! * ( ) + , = @ :, with no empty, . or .. parts.';
}

/** The Core Rule Set's request (911 to 944) and response (950 to 956) detection rules. */
export function isFirewallRuleId(ruleId: number): boolean {
  return (
    Number.isInteger(ruleId) &&
    ((ruleId >= 911_000 && ruleId <= 944_999) || (ruleId >= 950_000 && ruleId <= 956_999))
  );
}

/**
 * Whether the exclusion lets a request to `path` past rule `ruleId`. Like the rule the core
 * writes, a path matches by its start, so /se covers /search.
 */
export function covers(exclusion: SiteFirewallExclusion, ruleId: number, path: string): boolean {
  return (
    (exclusion.ruleId === undefined || exclusion.ruleId === ruleId) &&
    (exclusion.path === undefined || path.startsWith(exclusion.path))
  );
}

export function sameExclusion(a: SiteFirewallExclusion, b: SiteFirewallExclusion): boolean {
  return a.ruleId === b.ruleId && a.path === b.path;
}
