// @vitest-environment jsdom
import './setup/dom';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SignOutButton from '../src/components/admin/SignOutButton';
import { fakeFetch } from './helpers/fakeAdminFetch';

const noContent = () => new Response(null, { status: 204 });

beforeEach(() => {
  document.cookie = 'XSRF-TOKEN=xsrf; path=/';
});

describe('SignOutButton', () => {
  it('ends the session with the antiforgery header and goes to the shared sign-in page', async () => {
    const api = fakeFetch({ 'DELETE /api/v1/sessions/current': noContent() });
    const navigate = vi.fn();
    const user = userEvent.setup();
    render(<SignOutButton navigate={navigate} />);

    await user.click(screen.getByRole('button', { name: 'Sign out' }));

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/account/sign-in'));
    expect(api.calls('DELETE /api/v1/sessions/current')[0].headers.get('x-xsrf-token')).toBe(
      'xsrf',
    );
  });

  it('says so when the server cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    const navigate = vi.fn();
    const user = userEvent.setup();
    render(<SignOutButton navigate={navigate} />);

    await user.click(screen.getByRole('button', { name: 'Sign out' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('could not be reached');
    expect(navigate).not.toHaveBeenCalled();
  });
});
