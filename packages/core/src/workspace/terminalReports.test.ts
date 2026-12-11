import { describe, expect, it } from 'vitest';
import { readTerminalReports, reportsStatusInTerminal } from './terminalReports.js';

const report = (body: string) => `\x1b]7501;${body}\x1b\\`;
const events = (text: string) => readTerminalReports(text).events.map((one) => one.event);

describe('readTerminalReports', () => {
  it('reads every state Codex reports', () => {
    expect(events(report('state=idle:app=codex'))).toEqual(['session-end']);
    expect(events(report('state=working:app=codex'))).toEqual(['prompt']);
    expect(events(report('state=blocked:app=codex:kind=permission'))).toEqual(['needs-input']);
    expect(events(report('state=done:app=codex'))).toEqual(['stop']);
    expect(events(report('state=clear'))).toEqual(['session-end']);
  });

  it('keeps the order of several reports in one chunk', () => {
    const text = `a${report('state=working:app=codex')}b\x07${report('state=done:app=codex')}`;
    expect(events(text)).toEqual(['prompt', 'stop']);
  });

  it('marks a clear that takes back a single question', () => {
    expect(readTerminalReports(report('state=clear:id=startup/update')).events).toEqual([
      { event: 'session-end', scoped: true },
    ]);
  });

  it('puts a report back together wherever the output was cut', () => {
    const text = `x${report('state=blocked:app=codex:kind=question')}`;
    for (let cut = 1; cut < text.length; cut += 1) {
      const first = readTerminalReports(text.slice(0, cut));
      const second = readTerminalReports(text.slice(cut), first.carry);
      const seen = [...first.events, ...second.events].map((one) => one.event);
      expect(seen, `cut at ${cut}`).toEqual(['needs-input']);
      expect(second.carry).toBe('');
    }
  });

  it('never reads a report twice', () => {
    const first = readTerminalReports(`${report('state=done:app=codex')}\x1b`);
    expect(first.events).toHaveLength(1);
    expect(readTerminalReports('[2J', first.carry).events).toEqual([]);
  });

  it('ignores plain text, unknown states and other sequences', () => {
    expect(events('state=blocked:app=codex')).toEqual([]);
    expect(events(report('state=constructor:app=codex'))).toEqual([]);
    expect(events('\x1b]52;c;aGk=\x07\x1b[31mred\x1b[0m')).toEqual([]);
  });

  it('does not hoard a long sequence that never ends', () => {
    expect(readTerminalReports(`\x1b]52;c;${'a'.repeat(5000)}`).carry).toBe('');
  });

  it('sees the title older versions show while they wait', () => {
    const title = (text: string) => readTerminalReports(`\x1b]0;${text}\x07`).actionRequired;
    expect(title('[ ! ] Action Required | Fix the tests | app')).toBe(true);
    expect(title('[ . ] Action Required | app')).toBe(true);
    expect(title('⠼ Explain why Action Required shows | app')).toBe(false);
  });
});

describe('reportsStatusInTerminal', () => {
  it('is Codex only', () => {
    expect(reportsStatusInTerminal('codex-cli')).toBe(true);
    expect(reportsStatusInTerminal('claude-code')).toBe(false);
    expect(reportsStatusInTerminal('gemini-cli')).toBe(false);
  });
});
