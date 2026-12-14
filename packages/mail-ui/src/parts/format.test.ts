import { describe, expect, it } from 'vitest';
import { ago, bytes, count } from './format';

describe('numbers and times', () => {
  it.each([
    [0, '0 B'],
    [999, '999 B'],
    [1000, '1.0 KB'],
    [1536, '1.5 KB'],
    [10 * 1024 * 1024, '10 MB'],
    [5 * 1024 ** 3, '5.0 GB'],
  ])('%i bytes is %s', (value, text) => {
    expect(bytes(value)).toBe(text);
  });

  it('knows one from many', () => {
    expect(count(1, 'person', 'people')).toBe('1 person');
    expect(count(2100, 'person', 'people')).toBe('2,100 people');
  });

  it.each([
    [10_000, 'just now'],
    [60_000, '1 minute ago'],
    [7_200_000, '2 hours ago'],
    [3 * 86_400_000, '3 days ago'],
  ])('%i ms ago', (past, text) => {
    const now = Date.UTC(2026, 11, 14, 12);
    expect(ago(now - past, now)).toBe(text);
  });

  it('gives the date of what is long ago', () => {
    const now = Date.UTC(2026, 11, 14, 12);
    expect(ago(Date.UTC(2026, 5, 1, 12), now)).toBe('Jun 1, 2026');
  });
});
