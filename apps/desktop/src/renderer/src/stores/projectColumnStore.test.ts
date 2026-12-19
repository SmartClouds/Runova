import { beforeEach, describe, expect, it } from 'vitest';
import { useProjectColumnStore } from './projectColumnStore';

describe('projectColumnStore', () => {
  beforeEach(() => {
    localStorage.clear();
    useProjectColumnStore.setState({ folded: false });
  });

  it('starts open', () => {
    expect(useProjectColumnStore.getState().folded).toBe(false);
  });

  it('folds and opens again', () => {
    useProjectColumnStore.getState().toggleFolded();
    expect(useProjectColumnStore.getState().folded).toBe(true);
    useProjectColumnStore.getState().toggleFolded();
    expect(useProjectColumnStore.getState().folded).toBe(false);
  });

  it('remembers the choice between visits', () => {
    useProjectColumnStore.getState().toggleFolded();
    const saved = JSON.parse(localStorage.getItem('runova-project-column') ?? '{}');
    expect(saved.state.folded).toBe(true);
  });
});
