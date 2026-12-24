import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './dialog';

describe('DialogContent', () => {
  // jsdom does no layout, so this checks the rows by name. The projects e2e measures the space
  // under the buttons of a real confirm dialog.
  it('names no row that a short dialog would leave empty under its buttons', () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Close this pane?</DialogTitle>
          <DialogDescription>The agent will be stopped.</DialogDescription>
        </DialogContent>
      </Dialog>,
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveClass(
      'grid-rows-[auto_minmax(0,1fr)]',
      'has-[>:nth-child(2):last-child]:grid-rows-[auto]',
    );
  });

  it('counts a lone child and the close button as one row', () => {
    render(
      <Dialog open>
        <DialogContent aria-describedby={undefined}>
          <form>
            <DialogTitle>New list</DialogTitle>
          </form>
        </DialogContent>
      </Dialog>,
    );

    // The one-row rule looks for exactly these two elements.
    const dialog = screen.getByRole('dialog');
    expect(dialog.children).toHaveLength(2);
    expect(dialog.lastElementChild).toBe(screen.getByRole('button', { name: 'Close' }));
  });
});
