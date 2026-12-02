import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SpendRing } from './SpendRing';

describe('SpendRing', () => {
  it('is a meter of the included compute used', () => {
    render(<SpendRing usedUsd={9} includedUsd={18} billedUsd={0} />);

    const meter = screen.getByRole('meter', { name: 'Included compute used' });
    expect(meter).toHaveAttribute('aria-valuemin', '0');
    expect(meter).toHaveAttribute('aria-valuemax', '18');
    expect(meter).toHaveAttribute('aria-valuenow', '9');
    expect(meter).toHaveAttribute('aria-valuetext', '$9.00 of $18.00 included, 50%');
    expect(meter).toHaveAttribute('data-tone', 'primary');
    expect(meter).toHaveTextContent('50%');
  });

  it('warms near the limit and turns red once GitHub bills', () => {
    const { rerender } = render(<SpendRing usedUsd={16} includedUsd={18} billedUsd={0} />);
    expect(screen.getByRole('meter')).toHaveAttribute('data-tone', 'warning');

    rerender(<SpendRing usedUsd={18} includedUsd={18} billedUsd={2} />);
    expect(screen.getByRole('meter')).toHaveAttribute('data-tone', 'destructive');
    expect(screen.getByRole('meter')).toHaveTextContent('100%');
  });

  it('draws the arc in proportion to the share used', () => {
    render(<SpendRing usedUsd={4.5} includedUsd={18} billedUsd={0} size={100} />);

    const arc = screen.getByTestId('spend-ring-arc');
    const dash = Number(arc.getAttribute('stroke-dasharray'));
    const offset = Number(arc.getAttribute('stroke-dashoffset'));
    expect(offset / dash).toBeCloseTo(0.75);
  });

  it('says so when the plan, and so the allowance, is unknown', () => {
    render(<SpendRing usedUsd={0} includedUsd={null} billedUsd={0} />);

    const meter = screen.getByRole('meter');
    expect(meter).toHaveAttribute('aria-valuetext', 'Plan allowance unknown');
    expect(meter).not.toHaveAttribute('aria-valuenow');
    expect(meter).toHaveAttribute('data-tone', 'neutral');
    expect(meter).toHaveTextContent('?');
  });
});
