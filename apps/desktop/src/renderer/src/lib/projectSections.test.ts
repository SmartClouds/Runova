import { describe, expect, it } from 'vitest';
import { hiddenProjectSections, isProjectSectionId } from './projectSections';

describe('isProjectSectionId', () => {
  it('knows the sections and nothing else', () => {
    expect(isProjectSectionId('git')).toBe(true);
    expect(isProjectSectionId('nonsense')).toBe(false);
    expect(isProjectSectionId(null)).toBe(false);
  });
});

describe('hiddenProjectSections', () => {
  it('hides WordPress for a project that is not linked to a site', () => {
    expect(hiddenProjectSections({}, true).has('wordpress')).toBe(true);
  });

  it('shows WordPress once the project is linked', () => {
    const linked = { wordpress: { siteId: 's1' } } as never;
    expect(hiddenProjectSections(linked, true).has('wordpress')).toBe(false);
  });

  it('hides Review until diffray is installed', () => {
    expect(hiddenProjectSections({}, false).has('review')).toBe(true);
    expect(hiddenProjectSections({}, true).has('review')).toBe(false);
  });

  it('hides the old Schedule address, which now lives under Prompts', () => {
    expect(hiddenProjectSections({}, true).has('schedule')).toBe(true);
  });
});
