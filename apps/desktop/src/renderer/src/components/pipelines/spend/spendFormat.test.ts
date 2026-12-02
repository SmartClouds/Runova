import { describe, expect, it } from 'vitest';
import {
  allowanceShare,
  allowanceTone,
  currentPeriod,
  formatMinutes,
  formatRate,
  formatUsd,
  periodLabel,
  previousPeriod,
} from './spendFormat';

describe('formatUsd', () => {
  it('shows cents for everyday amounts', () => {
    expect(formatUsd(0)).toBe('$0.00');
    expect(formatUsd(4.2)).toBe('$4.20');
    expect(formatUsd(18)).toBe('$18.00');
    expect(formatUsd(999.994)).toBe('$999.99');
  });

  it('keeps a tiny amount from reading as nothing', () => {
    expect(formatUsd(0.004)).toBe('<$0.01');
  });

  it('shortens big amounts', () => {
    expect(formatUsd(1234.5)).toBe('$1.2k');
    expect(formatUsd(25_000)).toBe('$25k');
    expect(formatUsd(1_500_000)).toBe('$1.5M');
  });

  it('never prints NaN or a minus zero', () => {
    expect(formatUsd(Number.NaN)).toBe('$0.00');
    expect(formatUsd(-0)).toBe('$0.00');
  });
});

describe('formatMinutes', () => {
  it('groups thousands and shortens big counts', () => {
    expect(formatMinutes(0)).toBe('0 min');
    expect(formatMinutes(1)).toBe('1 min');
    expect(formatMinutes(1234)).toBe('1,234 min');
    expect(formatMinutes(12_345)).toBe('12.3k min');
    expect(formatMinutes(2_000_000)).toBe('2M min');
  });

  it('rounds partial minutes', () => {
    expect(formatMinutes(12.6)).toBe('13 min');
  });
});

describe('formatRate', () => {
  it('shows a per-minute rate with all the digits GitHub uses', () => {
    expect(formatRate(0.006)).toBe('$0.006/min');
    expect(formatRate(0.062)).toBe('$0.062/min');
    expect(formatRate(0.16)).toBe('$0.16/min');
    expect(formatRate(0)).toBe('Free');
  });
});

describe('periods', () => {
  it('names a month the way people say it', () => {
    expect(periodLabel({ year: 2026, month: 12 })).toBe('December 2026');
    expect(periodLabel({ year: 2027, month: 1 })).toBe('January 2027');
  });

  it('finds the current month in UTC, which is how GitHub bills', () => {
    expect(currentPeriod(new Date('2026-12-31T23:30:00-05:00'))).toEqual({ year: 2027, month: 1 });
    expect(currentPeriod(new Date('2026-06-15T12:00:00Z'))).toEqual({ year: 2026, month: 6 });
  });

  it('steps back a month, across the new year too', () => {
    expect(previousPeriod({ year: 2026, month: 12 })).toEqual({ year: 2026, month: 11 });
    expect(previousPeriod({ year: 2027, month: 1 })).toEqual({ year: 2026, month: 12 });
  });
});

describe('allowance', () => {
  it('measures how much of the included compute is used', () => {
    expect(allowanceShare(9, 18)).toBe(0.5);
    expect(allowanceShare(40, 18)).toBe(1);
    expect(allowanceShare(0, 18)).toBe(0);
    expect(allowanceShare(3, null)).toBe(0);
    expect(allowanceShare(3, 0)).toBe(0);
  });

  it('warms near the limit and turns red once GitHub bills', () => {
    expect(allowanceTone({ includedUsedUsd: 5, includedUsd: 18, billedUsd: 0 })).toBe('primary');
    expect(allowanceTone({ includedUsedUsd: 14.4, includedUsd: 18, billedUsd: 0 })).toBe('warning');
    expect(allowanceTone({ includedUsedUsd: 18, includedUsd: 18, billedUsd: 0 })).toBe('warning');
    expect(allowanceTone({ includedUsedUsd: 18, includedUsd: 18, billedUsd: 0.5 })).toBe(
      'destructive',
    );
    expect(allowanceTone({ includedUsedUsd: 0, includedUsd: null, billedUsd: 0 })).toBe('neutral');
    expect(allowanceTone({ includedUsedUsd: 0, includedUsd: null, billedUsd: 3 })).toBe(
      'destructive',
    );
  });
});
