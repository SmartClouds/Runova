import { beforeEach, describe, expect, it } from 'vitest';
import { EMPTY_RUN_REVIEW, useVersionReviewStore } from './versionReviewStore';

beforeEach(() => {
  useVersionReviewStore.setState({ runs: {} });
});

describe('versionReviewStore', () => {
  it('keeps picks, disk writes and the commit apart for each run', () => {
    const store = useVersionReviewStore.getState();
    store.setReviews('run-1', (prev) => ({ ...prev, 'a.json': { choices: ['revert'] } }));
    store.setDisk('run-1', 'a.json', { id: 'x'.repeat(40), reverted: [0] });
    store.setReviews('run-2', () => ({ 'b.json': { choices: ['keep'] } }));
    store.markCommitted('run-2');

    const { runs } = useVersionReviewStore.getState();
    expect(runs['run-1']).toEqual({
      reviews: { 'a.json': { choices: ['revert'] } },
      disk: { 'a.json': { id: 'x'.repeat(40), reverted: [0] } },
      committed: false,
    });
    expect(runs['run-2']).toEqual({
      reviews: { 'b.json': { choices: ['keep'] } },
      disk: {},
      committed: true,
    });
  });

  it('builds each update on the latest picks, so quick clicks all count', () => {
    const { setReviews } = useVersionReviewStore.getState();
    setReviews('run-1', (prev) => ({ ...prev, 'a.json': { choices: ['keep'] } }));
    setReviews('run-1', (prev) => ({ ...prev, 'b.json': { choices: ['revert'] } }));
    expect(useVersionReviewStore.getState().runs['run-1'].reviews).toEqual({
      'a.json': { choices: ['keep'] },
      'b.json': { choices: ['revert'] },
    });
  });

  it('forgets the oldest runs once there are more than eight', () => {
    const { setReviews } = useVersionReviewStore.getState();
    for (let n = 1; n <= 10; n += 1) setReviews(`run-${n}`, () => ({}));
    const ids = Object.keys(useVersionReviewStore.getState().runs);
    expect(ids).toHaveLength(8);
    expect(ids).not.toContain('run-1');
    expect(ids).not.toContain('run-2');
    expect(ids).toContain('run-10');
    // Updating a run already kept never drops another.
    setReviews('run-3', () => ({}));
    expect(Object.keys(useVersionReviewStore.getState().runs)).toHaveLength(8);
  });

  it('starts a run it has not seen from the empty review', () => {
    expect(useVersionReviewStore.getState().runs.unknown ?? EMPTY_RUN_REVIEW).toEqual({
      reviews: {},
      disk: {},
      committed: false,
    });
  });
});
