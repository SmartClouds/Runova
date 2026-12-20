import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { HelpMarkdown } from './HelpMarkdown';

vi.mock('@shared/help/images', () => ({
  helpImage: (src: string | undefined) =>
    src === 'images/vault-unlocked.webp'
      ? { url: '/assets/vault-unlocked.webp', width: 1200, height: 700 }
      : null,
}));

function renderMarkdown(markdown: string) {
  return render(
    <MemoryRouter>
      <HelpMarkdown slug="vault" markdown={markdown} sections={[]} />
    </MemoryRouter>,
  );
}

describe('HelpMarkdown pictures', () => {
  it('draws a bundled picture at its own size, loaded lazily, with its alt text', () => {
    renderMarkdown('Open it.\n\n![The vault, unlocked](images/vault-unlocked.webp)');
    const picture = screen.getByRole('img', { name: 'The vault, unlocked' });
    expect(picture.getAttribute('src')).toBe('/assets/vault-unlocked.webp');
    expect(picture.getAttribute('width')).toBe('1200');
    expect(picture.getAttribute('height')).toBe('700');
    expect(picture.getAttribute('loading')).toBe('lazy');
  });

  it('leaves out a picture that is not bundled instead of showing a broken one', () => {
    const { container } = renderMarkdown('Text.\n\n![Gone](images/missing.webp)');
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('Text.')).toBeTruthy();
  });

  it('shows the picture large when it is clicked', () => {
    renderMarkdown('![The vault, unlocked](images/vault-unlocked.webp)');
    fireEvent.click(screen.getByRole('button', { name: 'Show larger: The vault, unlocked' }));
    const dialog = screen.getByRole('dialog', { name: 'The vault, unlocked' });
    expect(dialog.querySelector('img')?.getAttribute('src')).toBe('/assets/vault-unlocked.webp');
  });
});
