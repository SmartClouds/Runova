import { describe, expect, it, vi } from 'vitest';
import { reuseFor } from './reuseFor';

describe('reuseFor', () => {
  it('answers from the last load until the time is up', async () => {
    let clock = 0;
    let count = 0;
    const load = vi.fn(async () => ++count);
    const get = reuseFor(1000, load, () => clock);

    expect(await get()).toBe(1);
    clock = 999;
    expect(await get()).toBe(1);
    clock = 1000;
    expect(await get()).toBe(2);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('shares a load that is still running', async () => {
    let finish: (value: string) => void = () => undefined;
    const load = vi.fn(() => new Promise<string>((resolve) => (finish = resolve)));
    const get = reuseFor(1000, load, () => 0);

    const first = get();
    const second = get();
    finish('done');

    expect(await first).toBe('done');
    expect(await second).toBe('done');
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('tries again after a failed load', async () => {
    const load = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce('back');
    const get = reuseFor(1000, load, () => 0);

    await expect(get()).rejects.toThrow('offline');
    expect(await get()).toBe('back');
  });
});
