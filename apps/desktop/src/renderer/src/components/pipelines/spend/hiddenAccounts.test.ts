import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { readHiddenAccounts, useHiddenAccounts } from './hiddenAccounts';

const KEY = 'runova:github-spend-hidden';

describe('hidden spend accounts', () => {
  beforeEach(() => localStorage.clear());

  it('reads junk in storage as nothing hidden', () => {
    localStorage.setItem(KEY, '{not json');
    expect(readHiddenAccounts()).toEqual([]);
    localStorage.setItem(KEY, JSON.stringify({ acme: true }));
    expect(readHiddenAccounts()).toEqual([]);
    localStorage.setItem(KEY, JSON.stringify(['acme', 7, null, 'acme', 'corp']));
    expect(readHiddenAccounts()).toEqual(['acme', 'corp']);
  });

  it('hides, shows and saves by login', () => {
    const { result } = renderHook(() => useHiddenAccounts());

    act(() => result.current.setHidden('acme', true));
    act(() => result.current.setHidden('corp', true));
    act(() => result.current.setHidden('acme', true));
    expect(result.current.isHidden('acme')).toBe(true);
    expect(JSON.parse(localStorage.getItem(KEY) ?? '[]')).toEqual(['corp', 'acme']);

    act(() => result.current.setHidden('acme', false));
    expect(result.current.isHidden('acme')).toBe(false);
    expect(result.current.hidden).toEqual(new Set(['corp']));

    act(() => result.current.showAll());
    expect(result.current.hidden.size).toBe(0);
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});
