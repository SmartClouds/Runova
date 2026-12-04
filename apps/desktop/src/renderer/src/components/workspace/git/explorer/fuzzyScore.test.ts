import { describe, expect, it } from 'vitest';
import { align, fitsWithin, isWordStart, wordStarts } from './fuzzyScore';

function startsIn(text: string): string {
  return [...text].filter((_, at) => isWordStart(text, at)).join('');
}

function marked(text: string, query: string, words: boolean): string[] | null {
  const found = align(text.toLowerCase(), wordStarts(text), query, 0, text.length, words);
  return found ? found.ranges.map(([from, to]) => text.slice(from, to)) : null;
}

describe('isWordStart', () => {
  it('finds humps, separators and digits', () => {
    expect(startsIn('workspaceSearchStore')).toBe('wSS');
    expect(startsIn('git-panel_view.tsx')).toBe('gpvt');
    expect(startsIn('handler12Event')).toBe('h1E');
  });

  it('starts a word at the last capital of a run that a word follows', () => {
    expect(startsIn('HTTPServer')).toBe('HS');
    expect(startsIn('parseURL')).toBe('pU');
  });

  it('reads letters outside ASCII by their case', () => {
    expect(startsIn('übersichtÄnderung')).toBe('üÄ');
  });
});

describe('wordStarts', () => {
  it('marks the same places isWordStart finds', () => {
    for (const text of [
      'workspaceSearchStore',
      'git-panel_view.tsx',
      'handler12Event',
      'HTTPServer',
      'IOError',
      'ÄpfelBäume',
      '__init__',
      '.env',
      'a',
      'v2Beta3',
      'src/HTTPServer2/x.ts',
    ]) {
      const marks = wordStarts(text);
      const expected = [...text].map((_, at) => (isWordStart(text, at) ? 1 : 0));
      expect([...marks.subarray(0, text.length)], text).toEqual(expected);
    }
  });
});

describe('fitsWithin', () => {
  function fits(text: string, query: string, span: number): boolean {
    return fitsWithin(text.toLowerCase(), wordStarts(text), query, 0, text.length, span);
  }

  it('needs the letters inside the span from a word start', () => {
    expect(fits('GitPanel', 'gtpnl', 12)).toBe(true);
    expect(fits('GitPanel', 'gtpnl', 7)).toBe(false);
    expect(fits('handler12345Event', 'hndlevt', 16)).toBe(false);
    expect(fits('handler1234Event', 'hndlevt', 16)).toBe(true);
  });

  it('starts only where a word starts', () => {
    expect(fits('agitpanel', 'gtpnl', 20)).toBe(false);
    expect(fits('aGitpanel', 'gtpnl', 20)).toBe(true);
  });

  it('agrees with align on which scattered matches are close enough', () => {
    const names = [
      'handler12345Event',
      'handler1Event',
      'GitPanel',
      'getTopPanelList',
      'PreRenameSecrets',
    ];
    for (const name of names) {
      for (const query of ['hndlevt', 'gtpnl', 'prs', 'gpl', 'esct']) {
        const span = query.length * 2 + 2;
        const found = align(name.toLowerCase(), wordStarts(name), query, 0, name.length, false);
        const close = found !== null && found.last - found.first + 1 <= span;
        if (close) expect(fits(name, query, span), `${name} ${query}`).toBe(true);
      }
    }
  });
});

describe('align', () => {
  it('starts every piece on a word when asked to', () => {
    expect(marked('PreRenameSecrets', 'prs', true)).toEqual(['P', 'R', 'S']);
    expect(marked('PreRenameSecrets', 'ens', true)).toBeNull();
  });

  it('lets later letters sit anywhere otherwise, but not the first', () => {
    expect(marked('GitPanel', 'gtpnl', false)).toEqual(['G', 'tP', 'n', 'l']);
    expect(marked('GitPanel', 'itpnl', false)).toBeNull();
  });

  it('picks the tightest lining-up, not the first one found', () => {
    expect(marked('store/restoreStore', 'store', true)).toEqual(['store']);
    expect(marked('sxxtore/Store', 'store', true)).toEqual(['Store']);
  });

  it('can be made to end past a point', () => {
    const text = 'ipc/explorer/ipc.ts';
    const found = align(text, wordStarts(text), 'ipc', 0, text.length, true, 13);
    expect(found?.first).toBe(13);
  });
});
