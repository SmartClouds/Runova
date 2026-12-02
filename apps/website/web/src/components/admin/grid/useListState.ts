import { useCallback, useEffect, useState } from 'react';

/** The page sizes a list offers; the first is its default and stays out of the address. */
export const PAGE_SIZES: readonly number[] = [20, 50, 100];

export interface Paging<S extends string = string> {
  /** An API sort value, or '' for the list's own order. */
  sort: S | '';
  page: number;
  pageSize: number;
}

/** The order and the page the address asks for, keeping only what the list offers. */
export function readPaging<S extends string>(
  query: URLSearchParams,
  sorts: readonly S[],
  sizes: readonly number[] = PAGE_SIZES,
): Paging<S> {
  const sort = query.get('sort');
  const page = Number(query.get('page'));
  const pageSize = Number(query.get('pageSize'));
  return {
    sort: sorts.find((each) => each === sort) ?? '',
    page: Number.isSafeInteger(page) && page > 1 ? page : 1,
    pageSize: sizes.includes(pageSize) ? pageSize : sizes[0],
  };
}

/** Adds the order and the page to the address, leaving out what is the default. */
export function writePaging(
  query: URLSearchParams,
  { sort, page, pageSize }: Paging,
  sizes: readonly number[] = PAGE_SIZES,
): URLSearchParams {
  if (sort) query.set('sort', sort);
  if (page > 1) query.set('page', String(page));
  if (pageSize !== sizes[0]) query.set('pageSize', String(pageSize));
  return query;
}

/** The API path of one page: the list's filters, then the order and the page. */
export function listPath(
  resource: string,
  filters: URLSearchParams,
  { sort, page, pageSize }: Paging,
): string {
  const query = new URLSearchParams(filters);
  if (sort) query.set('sort', sort);
  query.set('page', String(page));
  query.set('pageSize', String(pageSize));
  return `${resource}?${query}`;
}

/**
 * A list's filters, order and page, kept in the address so a reload or a shared link shows the
 * same list. A change starts again from the first page unless it names the page. `read` and
 * `write` must be module level functions.
 */
export function useListState<T extends Paging>(
  read: (search: string) => T,
  write: (state: T) => URLSearchParams,
) {
  const [state, setState] = useState(() => read(window.location.search));

  useEffect(() => {
    const search = write(state).toString();
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${search ? `?${search}` : ''}`,
    );
  }, [state, write]);

  const update = useCallback(
    (change: Partial<T>) => setState((current) => ({ ...current, page: 1, ...change })),
    [],
  );

  return [state, update] as const;
}
