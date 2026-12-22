import { fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { installRunovaBridge } from '../../../../test/renderer/runovaBridge';
import { HistoryNav } from './HistoryNav';

function Page(): React.JSX.Element {
  return (
    <TooltipProvider>
      <HistoryNav />
      <input aria-label="Name" />
      <p data-testid="path">{useLocation().pathname}</p>
    </TooltipProvider>
  );
}

/** On /two, with /one behind it. The component reads its place from the browser's own history. */
async function onTheSecondPage(platform: string): Promise<void> {
  installRunovaBridge({ platform });
  window.history.replaceState({ idx: 1 }, '');
  const router = createMemoryRouter([{ path: '*', element: <Page /> }], {
    initialEntries: ['/one', '/two'],
    initialIndex: 1,
  });
  render(<RouterProvider router={router} />);
  await screen.findByText('/two');
}

const path = (): string | null => screen.getByTestId('path').textContent;

describe('HistoryNav keys', () => {
  afterEach(() => window.history.replaceState(null, ''));

  it('leaves Option+Arrow in a text field to macOS, which moves by a word', async () => {
    await onTheSecondPage('darwin');
    const left = { key: 'ArrowLeft', code: 'ArrowLeft', altKey: true };
    // fireEvent is false when the page kept the key to itself.
    expect(fireEvent.keyDown(screen.getByLabelText('Name'), left)).toBe(true);
    expect(path()).toBe('/two');
    fireEvent.keyDown(document.body, left);
    await screen.findByText('/one');
  });

  it('goes back on Alt+Arrow in a text field elsewhere, as browsers do', async () => {
    await onTheSecondPage('win32');
    fireEvent.keyDown(screen.getByLabelText('Name'), { key: 'ArrowLeft', altKey: true });
    await screen.findByText('/one');
  });

  it.each([['ctrlKey'], ['metaKey'], ['shiftKey']])(
    'is not taken for a shortcut that also holds %s',
    async (modifier) => {
      await onTheSecondPage('darwin');
      fireEvent.keyDown(document.body, { key: 'ArrowLeft', altKey: true, [modifier]: true });
      expect(path()).toBe('/two');
    },
  );

  it('goes back on Cmd+[ on a Mac', async () => {
    await onTheSecondPage('darwin');
    fireEvent.keyDown(screen.getByLabelText('Name'), {
      key: '[',
      code: 'BracketLeft',
      metaKey: true,
    });
    await screen.findByText('/one');
  });
});
