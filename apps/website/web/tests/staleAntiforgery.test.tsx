// @vitest-environment jsdom
import './setup/dom';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Register } from '../src/components/account/AuthForms';
import { apiRequest } from '../src/lib/admin/api';
import { fakeFetch, json, problem } from './helpers/fakeAdminFetch';

// What the API answers when the X-XSRF-TOKEN header was issued for someone else, such as the
// user of a session that has since ended (AntiforgeryCheck.cs).
const antiforgeryRefused = () =>
  problem(400, 'validation-failed', {
    detail: 'The antiforgery token is missing or not valid.',
    errors: {
      antiforgery: ['Send the X-XSRF-TOKEN header with the value of the XSRF-TOKEN cookie.'],
    },
  });
const accepted = () => new Response(null, { status: 202 });

beforeEach(() => {
  // The token a signed-in session left behind.
  document.cookie = 'XSRF-TOKEN=stale; path=/';
  window.history.replaceState(null, '', '/account/register');
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.cookie = 'XSRF-TOKEN=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
});

describe('a stale antiforgery cookie', () => {
  it('gets a fresh token and sends the request once more', async () => {
    const api = fakeFetch({
      'POST /api/v1/accounts': [antiforgeryRefused(), accepted()],
      'GET /api/v1/csrf-tokens/current': json({ token: 'fresh' }),
    });

    const result = await apiRequest('/accounts', { method: 'POST', body: { email: 'a' } });

    expect(result).toMatchObject({ ok: true, status: 202 });
    expect(api.seen.map((each) => `${each.method} ${each.path}`)).toEqual([
      'POST /api/v1/accounts',
      'GET /api/v1/csrf-tokens/current',
      'POST /api/v1/accounts',
    ]);
    expect(api.seen[0].headers.get('x-xsrf-token')).toBe('stale');
    expect(api.seen[2].headers.get('x-xsrf-token')).toBe('fresh');
    expect(api.seen[2].body).toBe(api.seen[0].body);
  });

  it('tries only once, so a token the API keeps refusing comes back as the problem', async () => {
    const api = fakeFetch({
      'POST /api/v1/accounts': antiforgeryRefused(),
      'GET /api/v1/csrf-tokens/current': json({ token: 'fresh' }),
    });

    const result = await apiRequest('/accounts', { method: 'POST', body: {} });

    expect(result).toMatchObject({
      ok: false,
      problem: { status: 400, type: 'validation-failed' },
    });
    expect(api.calls('POST /api/v1/accounts')).toHaveLength(2);
  });

  it('leaves a plain validation error alone', async () => {
    const api = fakeFetch({
      'POST /api/v1/accounts': problem(400, 'validation-failed', {
        errors: { email: ['Enter an email address, like sam@example.com.'] },
      }),
    });

    await apiRequest('/accounts', { method: 'POST', body: {} });

    expect(api.seen).toHaveLength(1);
  });
});

async function fillRegister() {
  const user = userEvent.setup();
  render(<Register />);
  await user.type(screen.getByLabelText('Your name'), 'Eric Stone');
  await user.type(screen.getByLabelText('Email'), 'eric@example.com');
  await user.type(screen.getByLabelText('Password'), 'correct horse battery');
  await user.click(screen.getByRole('button', { name: 'Make account' }));
}

describe('Register after a session ended', () => {
  it('makes the account with a fresh token', async () => {
    fakeFetch({
      'GET /api/v1/sign-in-providers': json({ items: [] }),
      'POST /api/v1/accounts': [antiforgeryRefused(), accepted()],
      'GET /api/v1/csrf-tokens/current': json({ token: 'fresh' }),
    });

    await fillRegister();

    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
  });

  it('says why when the API refuses for a reason no field shows', async () => {
    fakeFetch({
      'GET /api/v1/sign-in-providers': json({ items: [] }),
      'POST /api/v1/accounts': antiforgeryRefused(),
      'GET /api/v1/csrf-tokens/current': json({ token: 'fresh' }),
    });

    await fillRegister();

    expect(
      await screen.findByText('The antiforgery token is missing or not valid.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Make account' })).toBeEnabled();
  });

  it('shows a captcha refusal even when no check is on the page', async () => {
    fakeFetch({
      'GET /api/v1/sign-in-providers': json({ items: [] }),
      'POST /api/v1/accounts': problem(400, 'validation-failed', {
        detail: 'Complete the check that you are a person, then try again.',
        errors: { captchaToken: ['Complete the check that you are a person, then try again.'] },
      }),
    });

    await fillRegister();

    expect(
      await screen.findByText('Complete the check that you are a person, then try again.'),
    ).toBeInTheDocument();
  });
});
