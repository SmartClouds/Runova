import { act, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeMail } from '../../../../../packages/mail-ui/src/testing/mail';
import { useKeys } from './keys';
import { type Connection, keepLive } from './live';
import { news } from './news';
import { setPreferences } from './preferences';
import { mailbox, thread } from './testing/samples';

class FakeConnection implements Connection {
  static all: FakeConnection[] = [];
  static refuses = 0;
  changed: () => void = () => undefined;
  closed: () => void = () => undefined;
  isStopped = false;
  constructor() {
    FakeConnection.all.push(this);
  }
  start = async () => {
    if (FakeConnection.refuses-- > 0) throw new Error('no');
  };
  stop = async () => {
    this.isStopped = true;
  };
  onChanged = (run: () => void) => {
    this.changed = run;
  };
  onClosed = (run: () => void) => {
    this.closed = run;
  };
}

describe('the live connection', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeConnection.all = [];
    FakeConnection.refuses = 0;
  });
  afterEach(() => vi.useRealTimers());
  const begin = () => {
    const refresh = vi.fn();
    const stop = keepLive(async () => new FakeConnection(), refresh);
    return { refresh, stop };
  };
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  it('reads again once for a burst of changes', async () => {
    const { refresh, stop } = begin();
    await wait(0);
    expect(refresh).toHaveBeenCalledTimes(0);
    for (let index = 0; index < 5; index++) FakeConnection.all[0]?.changed();
    await wait(1_000);
    expect(refresh).toHaveBeenCalledTimes(1);
    await wait(600_000);
    expect(refresh).toHaveBeenCalledTimes(1);
    stop();
    expect(FakeConnection.all[0]?.isStopped).toBe(true);
  });

  it('asks by itself while there is none, comes back, and reads what it missed', async () => {
    const { refresh, stop } = begin();
    await wait(0);
    FakeConnection.refuses = 8;
    FakeConnection.all[0]?.closed();
    await wait(61_000);
    expect(refresh).toHaveBeenCalledTimes(1);
    await wait(200_000);
    const before = refresh.mock.calls.length;
    expect(before).toBeGreaterThan(2);
    // It is there again, so nobody has to ask.
    await wait(300_000);
    expect(refresh).toHaveBeenCalledTimes(before);
    stop();
    await wait(300_000);
    expect(refresh).toHaveBeenCalledTimes(before);
  });
});

describe('news', () => {
  const shown: [string, NotificationOptions | undefined][] = [];
  class FakeNotification {
    static permission = 'granted';
    onclick: (() => void) | null = null;
    close = () => undefined;
    constructor(title: string, options?: NotificationOptions) {
      shown.push([title, options]);
    }
  }
  beforeEach(() => {
    shown.length = 0;
    localStorage.clear();
    vi.stubGlobal('Notification', FakeNotification);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('tells about new mail once, when it was asked to and nobody is looking', async () => {
    const items = [
      thread('new', { unread: 1, receivedAt: 2_000 }),
      thread('old', { receivedAt: 5 }),
    ];
    const mail = new FakeMail({ 'GET /mail/threads': { items, next: null } });
    const tell = news(mail.client, 1_000, () => undefined);

    await tell(mailbox());
    expect(shown).toEqual([]);
    setPreferences({ notifications: true });
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    await tell(mailbox());
    expect(shown).toEqual([]);

    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    await tell(mailbox());
    await tell(mailbox());
    expect(shown).toEqual([['Kim Moss', expect.objectContaining({ body: 'About new' })]]);
  });
});

describe('keys', () => {
  const press = (key: string, on: Element | Window = window, more = {}) =>
    act(() => {
      on.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...more }));
    });

  it('work alone and in pairs, and not while somebody types', async () => {
    const heard: string[] = [];
    const Screen = () => {
      useKeys({
        e: () => heard.push('e'),
        'g i': () => heard.push('g i'),
        i: () => heard.push('i'),
      });
      return <input aria-label="Words" />;
    };
    const { getByLabelText } = render(<Screen />);
    press('e');
    press('g');
    press('i');
    press('i');
    press('e', getByLabelText('Words'));
    press('e', window, { ctrlKey: true });
    await waitFor(() => expect(heard).toEqual(['e', 'g i', 'i']));
  });

  it('rest while a question is open', () => {
    const heard = vi.fn();
    const Screen = () => {
      useKeys({ e: heard });
      return <div role="dialog" aria-modal />;
    };
    render(<Screen />);
    press('e');
    expect(heard).not.toHaveBeenCalled();
  });
});
