// @vitest-environment jsdom
import './setup/dom';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Card } from '@/components/account/ui';

/**
 * Edge and Chrome on Windows smeared a card's green button into the card's blurred backdrop: a
 * flickering green glow in the 20px band along the card's left edge, beside "Make team" on the
 * Teams page. A card that sits in the page flow only ever has the page's own soft backdrop behind
 * it, so its blur softens nothing. Those cards carry .app-card, which keeps the glass look and
 * drops the backdrop filter. Dialogs, the monitor drawer and the rail still blur.
 */

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
const css = read('../src/styles/global.css');

describe('glass cards in the page flow', () => {
  it('drop the backdrop filter', () => {
    expect(css).toMatch(/\.app-glass\.app-card\s*\{\s*backdrop-filter:\s*none;\s*\}/);
  });

  it('include the account card', () => {
    const { container } = render(<Card>Teams</Card>);
    expect(container.firstElementChild).toHaveClass('app-glass', 'app-card');
  });

  it('include the monitor card and the sign-in panel', () => {
    expect(read('../src/components/account/monitoring/MonitorCard.tsx')).toMatch(
      /className="app-glass app-card /,
    );
    expect(read('../src/layouts/AuthLayout.astro')).toMatch(/'app-glass app-card /);
  });

  it('leave the blur on surfaces that float over the page', () => {
    expect(read('../src/components/account/monitoring/MonitorDrawer.tsx')).not.toMatch(/app-card/);
    expect(read('../src/layouts/AccountLayout.astro')).not.toMatch(/app-card/);
  });
});
