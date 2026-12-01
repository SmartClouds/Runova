import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { Radio } from './radio';

function Group({ disabled = false }: { disabled?: boolean }): React.JSX.Element {
  const [value, setValue] = useState('one');
  return (
    <fieldset disabled={disabled}>
      {['one', 'two'].map((option) => (
        <label key={option}>
          <Radio name="group" checked={value === option} onChange={() => setValue(option)} />
          {option}
        </label>
      ))}
    </fieldset>
  );
}

describe('Radio', () => {
  it('picks one of its group', async () => {
    const user = userEvent.setup();
    render(<Group />);

    await user.click(screen.getByRole('radio', { name: 'two' }));

    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'two' }).checked).toBe(true);
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'one' }).checked).toBe(false);
  });

  it('stays put inside a disabled fieldset', async () => {
    const user = userEvent.setup();
    render(<Group disabled />);

    await user.click(screen.getByRole('radio', { name: 'two' }));

    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'one' }).checked).toBe(true);
  });
});
