import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { AuthCard } from './AuthCard';

it('lights the top of the window by default', () => {
  render(<AuthCard title="Sign in">form</AuthCard>);
  expect(screen.getByTestId('auth-card-glow')).toBeInTheDocument();
});

it('leaves the top of the window dark when the glow is off', () => {
  render(
    <AuthCard title="Sign in" glow={false}>
      form
    </AuthCard>,
  );
  expect(screen.queryByTestId('auth-card-glow')).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
});
