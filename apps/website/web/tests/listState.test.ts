import { describe, expect, it } from 'vitest';
import { nextSort } from '../src/components/admin/grid/DataGrid';
import { listPath, readPaging, writePaging } from '../src/components/admin/grid/useListState';

const SORTS = ['name', '-name', 'createdAt', '-createdAt'] as const;
const read = (query: string) => readPaging(new URLSearchParams(query), SORTS);
const DEFAULTS = { sort: '', page: 1, pageSize: 20 };

describe('readPaging', () => {
  it('takes an order, a page and a page size the list offers', () => {
    expect(read('sort=-name&page=3&pageSize=100')).toEqual({
      sort: '-name',
      page: 3,
      pageSize: 100,
    });
  });

  it.each([
    `sort=${encodeURIComponent("'; DROP TABLE x; --")}`,
    `sort=${encodeURIComponent("' OR '1'='1")}`,
    'sort=%25',
    'sort=_',
    'sort=NAME',
    'page=0',
    'page=-1',
    'page=2.5',
    'page=1e400',
    'page=abc',
    'pageSize=1000000',
    'pageSize=21',
    'pageSize=-20',
  ])('keeps the default for %s', (query) => {
    expect(read(query)).toEqual(DEFAULTS);
  });
});

describe('the address and the API path', () => {
  it('leave the defaults out of the address, and always give the API the page', () => {
    expect(writePaging(new URLSearchParams(), { sort: '', page: 1, pageSize: 20 }).toString()).toBe(
      '',
    );
    expect(
      writePaging(new URLSearchParams('q=a'), { sort: '-name', page: 2, pageSize: 50 }).toString(),
    ).toBe('q=a&sort=-name&page=2&pageSize=50');
    expect(listPath('/users', new URLSearchParams(), { sort: '', page: 1, pageSize: 20 })).toBe(
      '/users?page=1&pageSize=20',
    );
  });

  it('encode a search so it stays one value, without changing the filters given', () => {
    const filters = new URLSearchParams();
    filters.set('q', "a&sort=-name#' %_");

    const path = listPath('/users', filters, { sort: 'name', page: 1, pageSize: 20 });

    const sent = new URL(path, 'https://runovahq.com').searchParams;
    expect(sent.getAll('q')).toEqual(["a&sort=-name#' %_"]);
    expect(sent.getAll('sort')).toEqual(['name']);
    expect(filters.has('page')).toBe(false);
  });
});

describe('nextSort', () => {
  /** The values a column goes through as its header is pressed, from the list's own order. */
  const presses = (key: string, first: 'asc' | 'desc', defaultValue: string) => {
    const seen: string[] = [];
    let value = '';
    for (let press = 0; press < 3; press += 1) {
      value = nextSort({ key, first }, value, defaultValue);
      seen.push(value);
    }
    return seen;
  };

  it('goes first direction, other direction, then back to the list order', () => {
    expect(presses('name', 'asc', '')).toEqual(['name', '-name', '']);
    expect(presses('lastSignInAt', 'desc', '')).toEqual(['-lastSignInAt', 'lastSignInAt', '']);
    expect(presses('title', 'asc', '-publishedAt')).toEqual(['title', '-title', '']);
  });

  it('flips the column the list is ordered by to begin with', () => {
    expect(presses('createdAt', 'desc', '-createdAt')).toEqual(['createdAt', '', 'createdAt']);
  });
});
