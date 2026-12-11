import type { AgentHookEvent } from './agentStatus.js';

/**
 * Codex says what it is doing in the terminal stream itself, with a sequence terminals ignore:
 * `ESC ] 7501 ; state=<state>:app=codex[:kind=<kind>][:id=<id>] ESC \`. The states are idle,
 * working, blocked (it asked the user something), done and clear. They are exact, so a CLI that
 * sends them is never judged by the words it prints.
 *
 * Older versions send no reports but do put "Action Required" in the window title while they
 * wait for an answer.
 */

/** CLIs that report their status in their own output. */
const REPORTING_CLIS = new Set(['codex-cli']);

export function reportsStatusInTerminal(cliId: string): boolean {
  return REPORTING_CLIS.has(cliId);
}

export interface TerminalReports {
  /** The states reported in this chunk, oldest first. */
  events: { event: AgentHookEvent; scoped: boolean }[];
  /** The window title says the agent is waiting for an answer. */
  actionRequired: boolean;
  /** The start of a sequence cut off by the end of the chunk. Pass it to the next call. */
  carry: string;
}

const EVENT_BY_STATE: Record<string, AgentHookEvent> = {
  working: 'prompt',
  blocked: 'needs-input',
  done: 'stop',
  idle: 'session-end',
  clear: 'session-end',
};

/** A sequence still unfinished after this much is something else (a pasted image, say). */
const MAX_CARRY = 1024;

const ESC = '\x1b';
// biome-ignore lint/suspicious/noControlCharactersInRegex: these are the sequence's own bytes
const OSC = /\x1b\](0|2|7501);([^\x07\x1b]*)(?:\x07|\x1b\\)/g;
const ACTION_REQUIRED = /^\[ [.!] \] Action Required\b/;

/** Reads the reports in a chunk of output. `carry` is what the previous call handed back. */
export function readTerminalReports(chunk: string, carry = ''): TerminalReports {
  const reports: TerminalReports = { events: [], actionRequired: false, carry: '' };
  const text = carry + chunk;
  if (!text.includes(ESC)) return reports;
  for (const [, code, body] of text.matchAll(OSC)) {
    if (code !== '7501') {
      reports.actionRequired = ACTION_REQUIRED.test(body);
      continue;
    }
    const fields = new Map(
      body.split(':').map((field): [string, string] => {
        const at = field.indexOf('=');
        return at < 0 ? [field, ''] : [field.slice(0, at), field.slice(at + 1)];
      }),
    );
    const state = fields.get('state') ?? '';
    const event = Object.hasOwn(EVENT_BY_STATE, state) ? EVENT_BY_STATE[state] : undefined;
    // `clear` with an id takes back one question, not everything the agent said before it.
    if (event) reports.events.push({ event, scoped: state === 'clear' && fields.has('id') });
  }
  reports.carry = unfinishedTail(text);
  return reports;
}

function unfinishedTail(text: string): string {
  const open = text.lastIndexOf(`${ESC}]`);
  const tail = open < 0 ? '' : text.slice(open);
  const closed = tail.includes('\x07') || tail.includes(`${ESC}\\`);
  if (tail && !closed) return tail.length <= MAX_CARRY ? tail : '';
  return text.endsWith(ESC) ? ESC : '';
}
