import type { BoardResult } from './model';

interface Pending<T> {
  apply: (value: T) => T;
}

/**
 * A value the server owns, with the changes that are on their way to it on top. A change shows at
 * once. When the server takes it, its answer goes into the value below, and when the server refuses,
 * the change is dropped, which is all it takes to undo it.
 *
 * Requests go out one after another, in the order the person made the changes, so a card that is
 * added and then moved is there by the time its move arrives.
 */
export class Overlay<T> {
  private base: T | null = null;
  private pending: Pending<T>[] = [];
  private tail: Promise<unknown> = Promise.resolve();
  private shown: T | null = null;

  constructor(private readonly changed: () => void) {}

  /** What to draw. */
  get value(): T | null {
    return this.shown;
  }

  /** What the server last said, without the changes on their way. */
  get settled(): T | null {
    return this.base;
  }

  get waiting(): number {
    return this.pending.length;
  }

  replace(base: T | null): void {
    this.base = base;
    this.draw();
  }

  update(change: (base: T) => T): void {
    if (this.base === null) return;
    this.base = change(this.base);
    this.draw();
  }

  /**
   * @param change.apply how the change looks while it is on its way
   * @param change.send the request, made once those before it are answered
   * @param change.settle puts the answer in the value; `apply` itself when the answer is empty
   */
  run<R>(change: {
    apply: (value: T) => T;
    send: () => Promise<BoardResult<R>>;
    settle?: (value: T, answer: R) => T;
  }): Promise<BoardResult<R>> {
    const entry: Pending<T> = { apply: change.apply };
    this.pending.push(entry);
    this.draw();
    const answer = this.tail.then(change.send).then((result) => {
      this.pending = this.pending.filter((each) => each !== entry);
      if (result.ok && this.base !== null) {
        this.base = change.settle
          ? change.settle(this.base, result.value)
          : change.apply(this.base);
      }
      this.draw();
      return result;
    });
    this.tail = answer;
    return answer;
  }

  private draw(): void {
    this.shown =
      this.base === null
        ? null
        : this.pending.reduce((value: T, each) => each.apply(value), this.base);
    this.changed();
  }
}
