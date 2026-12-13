import { describe, expect, it } from 'vitest';
import type { BoardLiveEvent, BoardLiveState } from '../../shared/boards/bridge';
import type { AlertHub } from '../dependencyAlerts/service';
import { createBoardLive } from './live';

function fakeHub() {
  let state: (next: BoardLiveState) => void = () => undefined;
  let changed: (change: unknown) => void = () => undefined;
  const hub: AlertHub = {
    start: async () => undefined,
    stop: async () => undefined,
    onNotification: () => undefined,
    onSummaryChanged: () => undefined,
    onReconnected: () => undefined,
    onState: (handler) => {
      state = handler;
    },
    onBoardChanged: (handler) => {
      changed = handler;
    },
  };
  return { hub, state: (next: BoardLiveState) => state(next), changed: (c: unknown) => changed(c) };
}

const setup = () => {
  const said: BoardLiveEvent[] = [];
  return { said, live: createBoardLive((event) => said.push(event)) };
};

describe('live boards', () => {
  it('passes on that a board changed, and nothing that is not that', () => {
    const { live, said } = setup();
    const { hub, changed } = fakeHub();
    live.attach(hub);
    const change = { teamId: 1, boardId: 2, revision: 3, home: false };
    changed({ ...change, secret: 'x' });
    changed(null);
    changed({ boardId: '2' });
    expect(said).toEqual([{ type: 'changed', change }]);
  });

  it('knows the connection, and says when it is back and something may have been missed', () => {
    const { live, said } = setup();
    expect(live.state()).toBe('away');
    const { hub, state } = fakeHub();
    live.attach(hub);
    state('connecting');
    state('live');
    expect(live.state()).toBe('live');
    state('connecting');
    state('live');
    expect(said).toEqual([
      { type: 'state', state: 'connecting', again: false },
      { type: 'state', state: 'live', again: false },
      { type: 'state', state: 'connecting', again: true },
      { type: 'state', state: 'live', again: true },
    ]);
  });

  it('counts a first try that failed as having been away', () => {
    const { live, said } = setup();
    const { hub, state } = fakeHub();
    live.attach(hub);
    state('connecting');
    state('away');
    state('live');
    expect(said.at(-1)).toEqual({ type: 'state', state: 'live', again: true });
  });

  it('is away once signed out, and deaf to the old connection', () => {
    const { live, said } = setup();
    const old = fakeHub();
    live.attach(old.hub);
    old.state('live');
    live.detach();
    expect(live.state()).toBe('away');
    old.state('live');
    old.changed({ teamId: 1, boardId: 2, revision: 3, home: false });
    expect(live.state()).toBe('away');
    expect(said).toHaveLength(2);
  });
});
