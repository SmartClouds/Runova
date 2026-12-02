// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { countLines, GoToLineDialog, parseLine } from './GoToLineDialog';

afterEach(cleanup);

describe('parseLine', () => {
  it('takes a line inside the file as it is', () => {
    expect(parseLine('12', 40)).toEqual({ line: 12 });
    expect(parseLine('  7 ', 40)).toEqual({ line: 7 });
  });

  it('lands a line past the end on the last one', () => {
    expect(parseLine('999', 40)).toEqual({ line: 40 });
  });

  it('refuses what is not a line', () => {
    expect(parseLine('0', 40).error).toBe('Lines start at 1.');
    expect(parseLine('abc', 40).error).toBe('Type a whole number, such as 42.');
    expect(parseLine('-3', 40).error).toBeDefined();
    expect(parseLine('2.5', 40).error).toBeDefined();
    expect(parseLine('', 40).error).toBeDefined();
  });
});

describe('countLines', () => {
  it('counts one more line than there are line breaks, as the editor shows them', () => {
    expect(countLines('')).toBe(1);
    expect(countLines('one')).toBe(1);
    expect(countLines('a\nb\nc\n')).toBe(4);
    expect(countLines('a\r\nb')).toBe(2);
  });
});

function renderDialog(lineCount = 120) {
  const onGo = vi.fn();
  const onClose = vi.fn();
  render(
    <GoToLineDialog open fileName="App.tsx" lineCount={lineCount} onGo={onGo} onClose={onClose} />,
  );
  return { onGo, onClose, field: screen.getByLabelText('Line number') };
}

describe('GoToLineDialog', () => {
  it('says how many lines there are and puts the cursor in the field', () => {
    const { field } = renderDialog();
    expect(screen.getByText('App.tsx has 120 lines.')).toBeInTheDocument();
    expect(field).toHaveAttribute('placeholder', '1 to 120');
    expect(field).toHaveFocus();
  });

  it('goes to the typed line on Enter and closes', () => {
    const { onGo, onClose, field } = renderDialog();
    fireEvent.change(field, { target: { value: '42' } });
    fireEvent.submit(field);
    expect(onGo).toHaveBeenCalledWith(42);
    expect(onClose).toHaveBeenCalled();
  });

  it('keeps Go off until something is typed', () => {
    const { field } = renderDialog();
    expect(screen.getByRole('button', { name: 'Go' })).toBeDisabled();
    fireEvent.change(field, { target: { value: '3' } });
    expect(screen.getByRole('button', { name: 'Go' })).toBeEnabled();
  });

  it('explains a refused answer and stays open', () => {
    const { onGo, onClose, field } = renderDialog();
    fireEvent.change(field, { target: { value: 'ten' } });
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Type a whole number, such as 42.');
    expect(onGo).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    // Typing again clears the complaint until the next try.
    fireEvent.change(field, { target: { value: '10' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('closes without moving on Cancel', () => {
    const { onGo, onClose } = renderDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalled();
    expect(onGo).not.toHaveBeenCalled();
  });

  it('reads "1 line" for a file of one line', () => {
    renderDialog(1);
    expect(screen.getByText('App.tsx has 1 line.')).toBeInTheDocument();
  });
});
