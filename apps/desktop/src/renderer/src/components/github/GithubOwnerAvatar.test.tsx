import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../test/renderer/renderWithProviders';
import { GithubOwnerAvatar } from './GithubOwnerAvatar';

const PICTURE = 'data:image/png;base64,AAAA';

describe('GithubOwnerAvatar', () => {
  it('falls back to the default icon when the picture can not be drawn', async () => {
    const { container } = renderWithProviders(
      <GithubOwnerAvatar owner={{ login: 'acme', type: 'organization' }} />,
      { bridge: { 'git.githubAvatar': async () => PICTURE } },
    );
    await waitFor(() => expect(container.querySelector('img')).toHaveAttribute('src', PICTURE));

    fireEvent.error(container.querySelector('img') as HTMLImageElement);

    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[data-default-avatar="organization"]')).toBeInTheDocument();
  });

  it('asks again for a missing picture the next time it is shown', async () => {
    const answers = [null, PICTURE];
    function List(): React.JSX.Element {
      const [open, setOpen] = useState(true);
      return (
        <>
          <button type="button" onClick={() => setOpen(!open)}>
            Toggle
          </button>
          {open ? <GithubOwnerAvatar owner={{ login: 'acme', type: 'organization' }} /> : null}
        </>
      );
    }
    const { container, user } = renderWithProviders(<List />, {
      bridge: { 'git.githubAvatar': async () => answers.shift() ?? null },
    });
    await waitFor(() => expect(answers).toHaveLength(1));
    expect(container.querySelector('img')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Toggle' }));
    await user.click(screen.getByRole('button', { name: 'Toggle' }));

    await waitFor(() => expect(container.querySelector('img')).toHaveAttribute('src', PICTURE));
  });

  it('keeps asking for a missing picture while it is shown, and stops once it has one', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const avatar = vi.fn(
        async (): Promise<string | null> => (avatar.mock.calls.length > 1 ? PICTURE : null),
      );
      const { container } = renderWithProviders(
        <GithubOwnerAvatar owner={{ login: 'acme', type: 'organization' }} />,
        { bridge: { 'git.githubAvatar': avatar } },
      );
      await waitFor(() => expect(avatar).toHaveBeenCalledTimes(1));

      await act(() => vi.advanceTimersByTimeAsync(11_000));
      await waitFor(() => expect(container.querySelector('img')).toHaveAttribute('src', PICTURE));
      await act(() => vi.advanceTimersByTimeAsync(60_000));

      expect(avatar).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows the default icon when the picture could not be read', () => {
    const { container } = renderWithProviders(
      <GithubOwnerAvatar owner={{ login: 'octo', type: 'user' }} />,
      {
        bridge: {
          'git.githubAvatar': async () => {
            throw new Error('offline');
          },
        },
      },
    );

    expect(container.querySelector('[data-default-avatar="user"]')).toBeInTheDocument();
  });
});
