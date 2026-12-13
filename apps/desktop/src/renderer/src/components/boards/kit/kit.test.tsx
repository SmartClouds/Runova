import { act, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { useConfirmStore } from '@/stores/confirmStore';
import {
  renderHookWithProviders,
  renderWithProviders,
} from '../../../../../test/renderer/renderWithProviders';
import { installRunovaBridge } from '../../../../../test/renderer/runovaBridge';
import {
  AppCheckbox,
  AppSelect,
  backgroundUrl,
  CardMarkdown,
  cardAddress,
  cardHref,
  connectHub,
  DateField,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  DownloadLink,
  goTo,
  HOME,
  PictureLink,
  previewUrl,
  Star,
  TimeField,
  transport,
  upload,
  useConfirm,
  useLoad,
  useQuery,
} from './index';

describe('addresses in the app', () => {
  it('stay inside its router, and the one for the clipboard opens from anywhere', () => {
    expect(HOME).toBe('#/boards');
    expect(cardHref(3)).toBe('#/boards/3');
    expect(cardHref(3, 9)).toBe('#/boards/3?card=9');
    expect(cardAddress(3, 9)).toBe('https://runovahq.com/account/boards/3?card=9');
    goTo(cardHref(3));
    expect(window.location.hash).toBe('#/boards/3');
    window.location.hash = '';
  });

  it('take pictures from the app’s own scheme, which holds the account', () => {
    expect(previewUrl(4)).toBe('board-file://api/card-attachments/4/previews');
    expect(backgroundUrl(3, 8)).toBe('board-file://api/boards/3/backgrounds/current?v=8');
  });

  it('keep what a board shows after the question mark', () => {
    const { result } = renderHookWithProviders(() => ({ query: useQuery(), at: useLocation() }), {
      route: '/boards/3?view=table',
    });
    const go = result.current.query[1];
    expect(result.current.query[0].get('view')).toBe('table');
    // Two changes before the page is drawn again must not undo each other.
    act(() => {
      go('push', (query) => query.set('card', '9'));
      go('replace', (query) => query.delete('view'));
    });
    expect(result.current.at.pathname + result.current.at.search).toBe('/boards/3?card=9');
    expect(result.current.query[1]).toBe(go);
  });
});

describe('the server', () => {
  it('is asked through main', async () => {
    const bridge = installRunovaBridge({
      'boards.request': { ok: true, value: { id: 1 }, etag: null },
      'boards.upload': { ok: true, value: { id: 2 }, etag: null },
    });
    await expect(transport.request('/boards/1', { method: 'DELETE' })).resolves.toMatchObject({
      ok: true,
    });
    expect(bridge.$fn('boards.request')).toHaveBeenCalledWith({
      path: '/boards/1',
      method: 'DELETE',
    });
    await upload('/cards/1/files', 'POST', new File(['hello'], 'a.txt', { type: 'text/plain' }));
    const sent = bridge.$fn('boards.upload').mock.calls[0]?.[0];
    expect(sent).toMatchObject({ path: '/cards/1/files', method: 'POST', name: 'a.txt' });
    expect(new TextDecoder().decode(sent.bytes)).toBe('hello');
  });

  it('gives a page its value, or why not, and again on request', async () => {
    const { result, bridge } = renderHookWithProviders(() => useLoad<{ id: number }>('/boards'), {
      bridge: {
        'boards.request': {
          ok: false,
          problem: { status: 0, type: 'network', title: 'No answer', detail: '', errors: {} },
        },
      },
    });
    await waitFor(() => expect(result.current.problem?.title).toBe('No answer'));
    expect(result.current.loading).toBe(false);
    bridge.$set('boards.request', { ok: true, value: { id: 1 }, etag: null });
    await act(() => result.current.reload());
    expect(result.current.value).toEqual({ id: 1 });
    expect(result.current.problem).toBeNull();
  });
});

describe('live changes', () => {
  const listen = () => {
    const changed = vi.fn();
    const connected = vi.fn();
    const state = vi.fn();
    const stop = connectHub({ on: { BoardChanged: changed }, connected, state });
    return { changed, connected, state, stop };
  };

  it('come from the connection main holds, which may be there already', async () => {
    const bridge = installRunovaBridge({ 'boards.liveState': async () => 'live' });
    const { changed, connected, state, stop } = listen();
    await waitFor(() => expect(state).toHaveBeenLastCalledWith('live'));
    expect(connected).toHaveBeenCalledExactlyOnceWith(false);
    const change = { teamId: 1, boardId: 2, revision: 3, home: false };
    bridge.$emit('boards.onLive', { type: 'changed', change });
    expect(changed).toHaveBeenCalledWith(change);
    bridge.$emit('boards.onLive', { type: 'state', state: 'connecting', again: true });
    bridge.$emit('boards.onLive', { type: 'state', state: 'live', again: true });
    expect(connected).toHaveBeenLastCalledWith(true);
    stop();
    expect(bridge.$listenerCount('boards.onLive')).toBe(0);
  });

  it('do not let a slow first answer undo a newer one', async () => {
    let answer: (state: string) => void = () => undefined;
    const bridge = installRunovaBridge({
      'boards.liveState': () => new Promise((resolve) => (answer = resolve)),
    });
    const { state } = listen();
    bridge.$emit('boards.onLive', { type: 'state', state: 'live', again: false });
    answer('away');
    await Promise.resolve();
    expect(state).toHaveBeenLastCalledWith('live');
  });
});

describe('what a card holds', () => {
  it('is drawn from its Markdown, with a line break where one was typed', () => {
    render(<CardMarkdown text={'**Bold**\nnext\n\n- [x] done\n\n[docs](https://example.com)'} />);
    expect(screen.getByText('Bold').tagName).toBe('STRONG');
    expect(screen.getByText('Bold').parentElement?.querySelector('br')).not.toBeNull();
    expect(screen.getByRole('checkbox')).toBeDisabled();
    expect(screen.getByRole('link', { name: 'docs' })).toHaveAttribute('target', '_blank');
  });

  it('can run nothing, and a picture from elsewhere is only a link to it', () => {
    const { container } = render(
      <CardMarkdown
        text={
          '<img src=x onerror=alert(1)><script>alert(1)</script>\n\n[a](javascript:alert(1))\n\n![Plan](https://example.com/a.png)'
        }
      />,
    );
    expect(container.querySelector('script, img')).toBeNull();
    expect(container.innerHTML).not.toContain('javascript:');
    expect(screen.getByRole('link', { name: 'Plan' })).toHaveAttribute(
      'href',
      'https://example.com/a.png',
    );
  });

  it('keeps a file where the person says, and says where', async () => {
    const { user, bridge } = renderWithProviders(
      <DownloadLink path="/card-attachments/3/downloads" name="a.pdf">
        Download
      </DownloadLink>,
      { bridge: { 'boards.download': { ok: true, value: { path: 'C:/a.pdf' }, etag: null } } },
    );
    await user.click(screen.getByRole('button', { name: 'Download' }));
    expect(bridge.$fn('boards.download')).toHaveBeenCalledWith({
      path: '/card-attachments/3/downloads',
      name: 'a.pdf',
    });
  });

  it('shows a picture large inside the app', async () => {
    const { user } = renderWithProviders(
      <PictureLink id={4} name="Plan.png">
        open
      </PictureLink>,
    );
    await user.click(screen.getByRole('button', { name: 'See Plan.png' }));
    expect(screen.getByRole('dialog', { name: 'Plan.png' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Plan.png' })).toHaveAttribute('src', previewUrl(4));
  });
});

describe('fields', () => {
  it('are the app’s own, and work by their label', async () => {
    const picked = vi.fn();
    const { user } = renderWithProviders(
      <>
        <label htmlFor="done">Done</label>
        <AppCheckbox id="done" checked={false} onChange={(e) => picked(e.target.checked)} />
        <label htmlFor="list">List</label>
        <AppSelect id="list" value="1" onChange={(e) => picked(e.target.value)}>
          <option value="1">To do</option>
          <option value="2">Doing</option>
        </AppSelect>
        <label htmlFor="due">Due</label>
        <DateField id="due" value="2026-12-13" onChange={picked} />
        <label htmlFor="time">Time</label>
        <TimeField id="time" value="17:00" onChange={picked} />
      </>,
    );
    await user.click(screen.getByLabelText('Done'));
    expect(picked).toHaveBeenLastCalledWith(true);
    await user.selectOptions(screen.getByLabelText('List'), 'Doing');
    expect(picked).toHaveBeenLastCalledWith('2');
    expect(screen.getByLabelText('Due')).toHaveTextContent('Dec 13, 2026');
    expect(screen.getByLabelText('Time')).toBeInTheDocument();
  });

  it('asks before something goes, with the app’s own question', async () => {
    const answers: boolean[] = [];
    function Page() {
      const { ask, dialog } = useConfirm();
      return (
        <>
          <button
            type="button"
            onClick={async () =>
              answers.push(
                await ask({ title: 'Delete it?', text: 'Gone.', confirm: 'Delete', danger: true }),
              )
            }
          >
            go
          </button>
          {dialog}
        </>
      );
    }
    const { user } = renderWithProviders(<Page />);
    await user.click(screen.getByRole('button', { name: 'go' }));
    expect(useConfirmStore.getState()).toMatchObject({
      open: true,
      title: 'Delete it?',
      confirmLabel: 'Delete',
      variant: 'destructive',
    });
    act(() => useConfirmStore.getState().resolve?.(true));
    await waitFor(() => expect(answers).toEqual([true]));
  });

  it('opens a dialog beside the page, below the window’s own buttons', async () => {
    function Page() {
      const [open, setOpen] = useState(true);
      return (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent side="right">
            <DialogTitle>Board menu</DialogTitle>
            <DialogClose />
          </DialogContent>
        </Dialog>
      );
    }
    const { user } = renderWithProviders(<Page />);
    expect(screen.getByRole('dialog', { name: 'Board menu' })).toHaveAttribute(
      'data-side',
      'right',
    );
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('draws a star that is only filled when the board has one', () => {
    const { container } = render(<Star className="fill-current" />);
    expect(container.querySelector('svg')).toHaveAttribute('fill', 'none');
    expect(container.querySelector('svg')).toHaveClass('fill-current');
  });
});
