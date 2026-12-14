import { describe, expect, it } from 'vitest';
import { EMPTY_QUERY, readQuery, writeQuery } from './searchQuery';

describe('a search', () => {
  it('is written and read back', () => {
    const parts = {
      ...EMPTY_QUERY,
      words: 'big "red car"',
      from: 'Kim Moss',
      label: 'later',
      after: '2026-01-31',
      hasFile: true,
      isUnread: true,
    };
    const text = writeQuery(parts);
    expect(text).toBe(
      'from:"Kim Moss" label:later after:2026-01-31 has:attachment is:unread big "red car"',
    );
    expect(readQuery(text)).toEqual(parts);
  });

  it('leaves what the form has no field for with the words', () => {
    expect(readQuery('is:read from:kim from:lee http://x.org IN:inbox')).toEqual({
      ...EMPTY_QUERY,
      from: 'kim',
      in: 'inbox',
      words: 'is:read from:lee http://x.org',
    });
  });

  it('cannot be broken out of with a quote', () => {
    expect(writeQuery({ ...EMPTY_QUERY, from: 'a" in:trash' })).toBe('from:"a  in:trash"');
    expect(writeQuery({ ...EMPTY_QUERY, subject: ' " ' })).toBe('');
  });
});
