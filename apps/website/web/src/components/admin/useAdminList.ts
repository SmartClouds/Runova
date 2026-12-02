import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest, type Problem } from '@/lib/admin/api';

export interface ListPage<T> {
  items: T[];
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

/**
 * One page of an admin list from the API, loaded again whenever the path changes or on `reload`.
 * While it loads, `list` still holds the page shown before. `onPastEnd` is told the last page
 * when the one asked for no longer exists, such as after archiving everything on it.
 */
export function useAdminList<T>(path: string, onPastEnd?: (lastPage: number) => void) {
  const [list, setList] = useState<ListPage<T> | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [turn, setTurn] = useState(0);
  const [settled, setSettled] = useState('');
  const summary = useRef<HTMLDivElement>(null);
  const pastEnd = useRef(onPastEnd);
  pastEnd.current = onPastEnd;
  const request = `${turn} ${path}`;

  useEffect(() => {
    let current = true;
    apiRequest<ListPage<T>>(path).then((response) => {
      if (!current) return;
      setSettled(request);
      if (!response.ok) {
        setProblem(response.problem);
        return;
      }
      const { items, page, totalPages } = response.value;
      if (items.length === 0 && totalPages > 0 && page > totalPages && pastEnd.current) {
        pastEnd.current(totalPages);
        return;
      }
      setList(response.value);
      setProblem(null);
    });
    return () => {
      current = false;
    };
  }, [path, request]);

  useEffect(() => {
    if (problem) summary.current?.focus();
  }, [problem]);

  const reload = useCallback(() => setTurn((current) => current + 1), []);

  return { list, problem, summary, loading: settled !== request, reload };
}

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** A date and time in the reader's own format, or the given word when there is none. */
export const formatTime = (time: string | null, none = 'Never') =>
  time ? dateTime.format(new Date(time)) : none;
