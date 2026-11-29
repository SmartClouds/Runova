/**
 * Wraps a load so every caller within `ms` of the last one gets the same answer, and callers
 * that arrive while it is still loading share that one load. A failed load is not kept, so the
 * next caller tries again.
 *
 * Phones poll, and two phones on one computer would otherwise each spend the GitHub rate limit.
 */
export function reuseFor<T>(ms: number, load: () => Promise<T>, now = Date.now): () => Promise<T> {
  let kept: { at: number; value: Promise<T> } | null = null;
  return () => {
    const at = now();
    if (kept && at - kept.at < ms) return kept.value;
    const value = load();
    const entry = { at, value };
    kept = entry;
    value.catch(() => {
      if (kept === entry) kept = null;
    });
    return value;
  };
}
