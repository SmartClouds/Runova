import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../test/renderer/renderWithProviders';

/**
 * The dialog body scrolls (`overflow-y-auto`), and a scroller clips on the x axis too. A field's
 * focus ring is a 3px box-shadow outside its edge, so a field flush with the scroller had its
 * left and right edge cut off the moment it was focused.
 */

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const { GitSetupWizard } = await import('./GitSetupWizard');

/** The closest ancestor that clips its children by scrolling. */
function scrollerAround(element: HTMLElement): HTMLElement {
  let node: HTMLElement | null = element.parentElement;
  while (node && !node.className.split(/\s+/).includes('overflow-y-auto')) {
    node = node.parentElement;
  }
  if (!node) throw new Error('No scroller around the field');
  return node;
}

describe('GitSetupWizard', () => {
  it('leaves room around the fields for their focus ring', () => {
    renderWithProviders(
      <GitSetupWizard
        projectId="proj-1"
        folderPath="E:\\sites\\demo"
        isRepo={false}
        currentBranch={null}
        open
        onOpenChange={() => undefined}
      />,
    );

    const classes = scrollerAround(screen.getByDisplayValue('master')).className.split(/\s+/);
    // px-1 and py-1 give the ring 4px inside the scroller, -mx-1 cancels the sideways part so the
    // fields keep their width.
    expect(classes).toEqual(expect.arrayContaining(['px-1', 'py-1', '-mx-1']));
  });
});
