import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { sku } from '../../../../../test/renderer/githubSpendFixtures';
import { RunnerMixBar } from './RunnerMixBar';

describe('RunnerMixBar', () => {
  it('splits the minutes by operating system, biggest first', () => {
    render(
      <RunnerMixBar
        skus={[
          sku({ sku: 'actions_windows', family: 'windows', minutes: 250 }),
          sku({ sku: 'actions_linux', family: 'linux', minutes: 600 }),
          sku({ sku: 'actions_linux_arm', family: 'linux', minutes: 100 }),
          sku({ sku: 'actions_macos', family: 'macos', minutes: 50 }),
        ]}
      />,
    );

    const bar = screen.getByRole('img', { name: 'Minutes by runner' });
    expect(bar).toHaveAccessibleName('Minutes by runner');
    const segments = within(bar).getAllByTestId('runner-mix-segment');
    expect(segments.map((segment) => segment.dataset.family)).toEqual([
      'linux',
      'windows',
      'macos',
    ]);
    expect(segments.map((segment) => segment.style.width)).toEqual(['70%', '25%', '5%']);

    const legend = screen.getByRole('list', { name: 'Runner legend' });
    expect(
      within(legend)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Linux70%', 'Windows25%', 'macOS5%']);
  });

  it('can leave the legend out for a compact tile', () => {
    render(<RunnerMixBar skus={[sku({ sku: 'actions_linux' })]} legend={false} />);
    expect(screen.queryByRole('list', { name: 'Runner legend' })).toBeNull();
  });

  it('shows an empty track when no hosted minutes were used', () => {
    render(<RunnerMixBar skus={[]} />);

    expect(screen.getByRole('img', { name: 'Minutes by runner' })).toBeInTheDocument();
    expect(screen.queryAllByTestId('runner-mix-segment')).toHaveLength(0);
    expect(screen.getByText('No GitHub-hosted minutes yet')).toBeInTheDocument();
  });
});
