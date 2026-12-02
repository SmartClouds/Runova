import { type ReactNode, useEffect, useRef, useState } from 'react';
import { type BulkAction, type BulkResult, runBulk } from '@/lib/admin/bulk';
import type { RowAction } from './RowMenu';
import type { Selection } from './useSelection';

/** A bulk action as the grid shows it. */
export type GridAction<T> = BulkAction<T> & {
  icon: ReactNode;
  /** Tints the button red, for an action that takes something away. */
  danger?: boolean;
};

interface Question<T> {
  action: GridAction<T>;
  rows: T[];
  fromSelection: boolean;
}

/**
 * Runs an action over rows, from the selection or from one row's menu: asks first when the action
 * says so, reports how far it is, keeps what could not be done selected and loads the list again.
 */
export function useBulkRun<T>({
  rowKey,
  rowName,
  selection,
  reload,
  resetKey,
}: {
  rowKey: (row: T) => number;
  rowName: (row: T) => string;
  selection: Selection<T>;
  reload: () => void;
  /** What the list shows; a new one drops the last run's report. */
  resetKey: string;
}) {
  const [question, setQuestion] = useState<Question<T> | null>(null);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState('');
  const [result, setResult] = useState<BulkResult | null>(null);
  const [shown, setShown] = useState(resetKey);
  /** Where focus goes when the question closes. */
  const returnTo = useRef<HTMLElement | null>(null);

  if (shown !== resetKey) {
    setShown(resetKey);
    if (!running) {
      setStatus('');
      setResult(null);
    }
  }

  // A run is not atomic: leaving the page stops it partway, so the browser asks first.
  useEffect(() => {
    if (!running) return;
    const guard = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [running]);

  const go = async ({ action, rows, fromSelection }: Question<T>) => {
    setRunning(true);
    setResult(null);
    const done = await runBulk(rows, action, {
      rowKey,
      rowName,
      onProgress: (at, of) => setStatus(`${action.progress} ${at} of ${of}`),
    });
    setStatus(`${action.done} ${done.done} of ${rows.length}.`);
    setResult(done.failed.length > 0 ? done : null);
    if (fromSelection) selection.keep([...done.failed.map((each) => each.id), ...done.notTried]);
    setRunning(false);
    reload();
  };

  const start = (
    action: GridAction<T>,
    rows: T[],
    from: HTMLElement | null,
    fromSelection: boolean,
  ) => {
    const applicable = rows.filter(action.applies);
    if (running || applicable.length === 0) return;
    const next = { action, rows: applicable, fromSelection };
    returnTo.current = from;
    if (action.confirm) setQuestion(next);
    else void go(next);
  };

  return {
    question,
    running,
    status,
    result,
    returnTo,
    start,
    /** The actions that would change this row, for its menu. */
    rowActions: (row: T, actions: GridAction<T>[]): RowAction[] =>
      actions
        .filter((action) => action.applies(row))
        .map((action) => ({
          id: action.id,
          label: action.label,
          icon: action.icon,
          danger: action.danger,
          onSelect: (trigger) => start(action, [row], trigger, false),
        })),
    confirm: () => {
      if (question) void go(question);
      setQuestion(null);
    },
    cancel: () => setQuestion(null),
    dismiss: () => setResult(null),
  };
}

export type BulkRun<T> = ReturnType<typeof useBulkRun<T>>;
