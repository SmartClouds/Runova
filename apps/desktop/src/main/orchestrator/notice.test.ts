import { describe, expect, it } from 'vitest';
import { appNotice, phoneNotice } from './notice';

const run = { id: 'f6d852a4', projectId: 'p1' };
const at = new Date('2026-12-14T10:00:00Z');

describe('what a phone hears about a team', () => {
  it.each([
    ['plan', 'team-attention'],
    ['question', 'team-attention'],
    ['needs-you', 'team-attention'],
    ['paused', 'team-attention'],
    ['ready', 'team-attention'],
    ['finished', 'team-finished'],
  ] as const)('a %s notice is %s', (kind, status) => {
    expect(phoneNotice(run, kind, 'Shop')).toEqual({
      category: 'relay',
      status,
      project: 'Shop',
      // Tells a run from a relay's project, so a tap opens the right screen.
      itemId: 'team:f6d852a4',
    });
  });

  it('never holds what the team asked or said', () => {
    const notice = { kind: 'question' as const, title: 'Sonnet asks', body: 'My key is hunter2' };
    expect(JSON.stringify(phoneNotice(run, notice.kind, 'Shop'))).not.toContain('hunter2');
  });

  it('names the app when the project is gone', () => {
    expect(phoneNotice(run, 'plan', null).project).toBe('Runova');
  });
});

describe('the notification in the app', () => {
  it('opens the run, and tells needing you from being done', () => {
    const notice = { kind: 'question' as const, title: 'Sonnet 1 asks', body: 'Which port?' };
    expect(appNotice(run, notice, 'Shop', at)).toEqual({
      id: `orchestrator:f6d852a4:${at.getTime().toString(36)}:question`,
      kind: 'orchestrator-attention',
      title: 'Sonnet 1 asks',
      body: 'Which port?',
      projectId: 'p1',
      projectName: 'Shop',
      htmlUrl: null,
      route: '/orchestrator?run=f6d852a4',
      createdAt: at.toISOString(),
      read: false,
    });
    const finished = appNotice(run, { ...notice, kind: 'finished' }, null, at);
    expect(finished).toMatchObject({ kind: 'orchestrator-finished', projectName: '' });
  });
});
