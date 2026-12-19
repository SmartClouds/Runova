import { describe, expect, it } from 'vitest';
import { rememberable, restoreTarget, switchTarget } from './projectDetailTab';

describe('rememberable', () => {
  it('has nothing to keep on Overview', () => {
    expect(rememberable(new URLSearchParams())).toBeNull();
  });

  it('keeps the tab', () => {
    expect(rememberable(new URLSearchParams('tab=packages'))).toBe('tab=packages');
  });

  it('keeps the sub-view next to its tab', () => {
    expect(rememberable(new URLSearchParams('tab=prompts&view=scheduled'))).toBe(
      'tab=prompts&view=scheduled',
    );
  });

  it('leaves out anything that was meant for one visit', () => {
    expect(rememberable(new URLSearchParams('tab=git&edit=run&createRun=ai'))).toBe('tab=git');
  });

  it('does not keep a sub-view without a tab', () => {
    expect(rememberable(new URLSearchParams('view=errors'))).toBeNull();
  });
});

describe('restoreTarget', () => {
  it('opens the remembered tab when the address says nothing', () => {
    const target = restoreTarget(new URLSearchParams(), 'tab=security');
    expect(target?.toString()).toBe('tab=security');
  });

  it('brings the sub-view back too', () => {
    const target = restoreTarget(new URLSearchParams(), 'tab=prompts&view=drafts');
    expect(target?.toString()).toBe('tab=prompts&view=drafts');
  });

  it('leaves the address alone when nothing was remembered', () => {
    expect(restoreTarget(new URLSearchParams(), null)).toBeNull();
    expect(restoreTarget(new URLSearchParams(), '')).toBeNull();
  });

  it('lets a link to a tab win', () => {
    expect(restoreTarget(new URLSearchParams('tab=git'), 'tab=security')).toBeNull();
  });

  it('does not override a one-shot param on the way in', () => {
    expect(restoreTarget(new URLSearchParams('edit=run'), 'tab=security')).toBeNull();
    expect(restoreTarget(new URLSearchParams('createRun=ai'), 'tab=security')).toBeNull();
  });

  it('ignores a remembered address that names no tab', () => {
    expect(restoreTarget(new URLSearchParams(), 'view=errors')).toBeNull();
  });
});

describe('switchTarget', () => {
  const none = new Set<string>();

  it('opens the other project on the same section', () => {
    expect(switchTarget(new URLSearchParams('tab=git'), 'b', none)).toBe('/projects/b?tab=git');
  });

  it('opens Overview when the page is on Overview', () => {
    expect(switchTarget(new URLSearchParams(), 'b', none)).toBe('/projects/b');
  });

  it('keeps the sub-view next to its section', () => {
    expect(switchTarget(new URLSearchParams('tab=prompts&view=scheduled'), 'b', none)).toBe(
      '/projects/b?tab=prompts&view=scheduled',
    );
  });

  it('falls back to Overview when the other project has no such section', () => {
    expect(switchTarget(new URLSearchParams('tab=wordpress'), 'b', new Set(['wordpress']))).toBe(
      '/projects/b',
    );
  });

  it('drops a section name it does not know', () => {
    expect(switchTarget(new URLSearchParams('tab=nonsense'), 'b', none)).toBe('/projects/b');
  });

  it('leaves out anything that was meant for one visit', () => {
    expect(switchTarget(new URLSearchParams('tab=git&edit=run&createRun=ai'), 'b', none)).toBe(
      '/projects/b?tab=git',
    );
  });

  it('keeps the id safe in the address', () => {
    expect(switchTarget(new URLSearchParams(), 'a/b?c', none)).toBe('/projects/a%2Fb%3Fc');
  });
});
