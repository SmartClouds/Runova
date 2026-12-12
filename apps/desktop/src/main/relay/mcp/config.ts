import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { relayCapabilities } from '@runova/core';
import { app } from 'electron';
import { portFilePath } from '../../notifications/hookServer';
import { RELAY_MCP_SCRIPT, RELAY_MCP_SERVER, relayBridgeScriptSource } from './bridgeScript';

/**
 * The Relay MCP server is handed to each leg's CLI on its command line, never written into the
 * project: one shared script and config in the app's data folder serve every leg, since the
 * script finds its leg through the session id in its environment.
 */

function relayDir(): string {
  return join(app.getPath('userData'), 'relay');
}

async function writeIfChanged(path: string, content: string): Promise<void> {
  const current = await readFile(path, 'utf8').catch(() => null);
  if (current !== content) await writeFile(path, content, 'utf8');
}

export interface RelayMcpFiles {
  script: string;
  /** `--mcp-config` for Claude Code. */
  claudeConfig: string;
  /** `--additional-mcp-config @file` for Copilot, which wants a type and a tool list. */
  copilotConfig: string;
}

/** One MCP server for the sessions Runova starts: its script and the configs, by these names. */
export interface SessionMcpServer {
  name: string;
  scriptFile: string;
  claudeFile: string;
  copilotFile: string;
  source(portFile: string): string;
}

const RELAY: SessionMcpServer = {
  name: RELAY_MCP_SERVER,
  scriptFile: RELAY_MCP_SCRIPT,
  claudeFile: 'mcp.json',
  copilotFile: 'copilot-mcp.json',
  source: (portFile) => relayBridgeScriptSource({ portFile }),
};

const prepared = new Map<string, Promise<RelayMcpFiles | null>>();

function mcpFiles(server: SessionMcpServer): Promise<RelayMcpFiles | null> {
  const known = prepared.get(server.name);
  if (known) return known;
  const files = (async () => {
    const dir = relayDir();
    await mkdir(dir, { recursive: true });
    const script = join(dir, server.scriptFile);
    const claudeConfig = join(dir, server.claudeFile);
    const copilotConfig = join(dir, server.copilotFile);
    await writeIfChanged(script, server.source(portFilePath()));
    const entry = { command: 'node', args: [script] };
    await writeIfChanged(
      claudeConfig,
      `${JSON.stringify({ mcpServers: { [server.name]: entry } }, null, 2)}\n`,
    );
    await writeIfChanged(
      copilotConfig,
      `${JSON.stringify({ mcpServers: { [server.name]: { type: 'local', ...entry, tools: ['*'] } } }, null, 2)}\n`,
    );
    return { script, claudeConfig, copilotConfig };
  })().catch(() => {
    prepared.delete(server.name);
    return null;
  });
  prepared.set(server.name, files);
  return files;
}

/** The flags that give a CLI the Relay MCP server for one session. */
export function relayMcpLaunchArgs(cliId: string): Promise<string[]> {
  return mcpLaunchArgs(cliId, RELAY);
}

/**
 * The flags that give a CLI one of these servers for one session, or none for a CLI that cannot
 * take one on its command line. Paths use forward slashes, which every one of these accepts. Codex
 * values are TOML literal strings (single quotes): Windows PowerShell 5.1 mangles double quotes
 * inside an argument it hands a native program.
 */
export async function mcpLaunchArgs(cliId: string, server: SessionMcpServer): Promise<string[]> {
  const kind = relayCapabilities(cliId).mcp;
  if (!kind) return [];
  const files = await mcpFiles(server);
  if (!files) return [];
  const slash = (path: string) => path.replaceAll('\\', '/');
  switch (kind) {
    case 'claude':
      return [
        '--mcp-config',
        slash(files.claudeConfig),
        '--allowedTools',
        `mcp__${server.name}__*`,
      ];
    case 'codex':
      return [
        '-c',
        `mcp_servers.${server.name}.command='node'`,
        '-c',
        `mcp_servers.${server.name}.args=['${slash(files.script)}']`,
      ];
    case 'copilot':
      return ['--additional-mcp-config', `@${slash(files.copilotConfig)}`];
  }
}
