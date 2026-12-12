// @vitest-environment jsdom
import '../setup/dom';
import { describe, expect, it } from 'vitest';
import { aCard, aContent, aList } from '../../../../desktop/src/shared/boards/testing';
import { titlesIn } from '../../src/components/account/boards/AddCard';
import { numberIn } from '../../src/components/account/boards/CardFields';
import { dropped, withEdge } from '../../src/components/account/boards/drag';
import { step } from '../../src/components/account/boards/moves';
import { cardMarkdown } from '../../src/lib/account/boards/markdown';

const CONTENT = aContent({
  lists: [aList(1, { name: 'To do' }), aList(2, { name: 'Doing' }), aList(3, { name: 'Done' })],
  cards: [
    aCard(1, { listId: 1 }),
    aCard(2, { listId: 1 }),
    aCard(3, { listId: 1 }),
    aCard(4, { listId: 2 }),
  ],
});

describe('a step with the keyboard', () => {
  it('goes one place up or down', () => {
    expect(step(CONTENT, 2, 'up')).toMatchObject({ list: { id: 1 }, at: 1, of: 3 });
    expect(step(CONTENT, 2, 'down')).toMatchObject({ at: 3, place: { afterId: 3 } });
    expect(step(CONTENT, 1, 'up')).toBeNull();
    expect(step(CONTENT, 3, 'down')).toBeNull();
  });

  it('keeps its height in the list beside, and stops at the last list', () => {
    expect(step(CONTENT, 3, 'right')).toMatchObject({ list: { id: 2 }, at: 2, of: 2 });
    expect(step(CONTENT, 1, 'left')).toBeNull();
    expect(step(CONTENT, 4, 'right')).toMatchObject({ list: { id: 3 }, at: 1, of: 1 });
  });

  it('goes to an end', () => {
    expect(step(CONTENT, 3, 'top')).toMatchObject({ at: 1, place: { place: 'top' } });
    expect(step(CONTENT, 1, 'bottom')).toMatchObject({ at: 3, place: { afterId: 3 } });
  });

  it('steps over the cards a filter hides', () => {
    expect(step(CONTENT, 1, 'down', (card) => card.id !== 2)).toMatchObject({
      place: { afterId: 3 },
      at: 2,
      of: 2,
    });
  });
});

describe('a drop', () => {
  const over = (data: Record<string, unknown>, edge: 'top' | 'bottom' | 'left' | 'right') => {
    const element = document.createElement('div');
    element.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
    const input = {
      clientX: edge === 'left' ? 1 : edge === 'right' ? 99 : 50,
      clientY: edge === 'top' ? 1 : edge === 'bottom' ? 99 : 50,
    };
    return withEdge(data, {
      element,
      input: input as Parameters<typeof withEdge>[1]['input'],
      allowedEdges: edge === 'left' || edge === 'right' ? ['left', 'right'] : ['top', 'bottom'],
    });
  };

  it('puts a card before or after the one under it', () => {
    const on = { type: 'card', cardId: 4, listId: 2 };
    expect(dropped(CONTENT, { type: 'card', cardId: 1 }, over(on, 'bottom'))).toEqual({
      type: 'card',
      cardId: 1,
      listId: 2,
      place: { afterId: 4 },
    });
    expect(dropped(CONTENT, { type: 'card', cardId: 1 }, over(on, 'top'))).toMatchObject({
      place: { place: 'top' },
    });
  });

  it('takes a card into an empty list, and to the end of one with room below', () => {
    const target = (listId: number) => ({ type: 'list-body', listId });
    expect(dropped(CONTENT, { type: 'card', cardId: 1 }, target(3))).toMatchObject({
      listId: 3,
      place: {},
    });
    expect(dropped(CONTENT, { type: 'card', cardId: 1 }, target(2))).toMatchObject({
      listId: 2,
      place: { afterId: 4 },
    });
  });

  it('moves a list beside another', () => {
    const on = { type: 'list', listId: 3 };
    expect(dropped(CONTENT, { type: 'list', listId: 1 }, over(on, 'right'))).toEqual({
      type: 'list',
      listId: 1,
      place: { afterId: 3 },
    });
  });

  it('does nothing outside, or where it already was', () => {
    expect(dropped(CONTENT, { type: 'card', cardId: 1 }, undefined)).toBeNull();
    const self = { type: 'card', cardId: 1, listId: 1 };
    expect(dropped(CONTENT, { type: 'card', cardId: 1 }, over(self, 'top'))).toBeNull();
  });
});

describe('what is typed', () => {
  it('makes a card of each line, without its list marks', () => {
    expect(titlesIn('- Write\n2. Review\n\n  * Ship  \n-5 degrees')).toEqual([
      'Write',
      'Review',
      'Ship',
      '-5 degrees',
    ]);
  });

  it('reads a number written either way', () => {
    expect(numberIn(' 12,5 ')).toBe('12.5');
    expect(numberIn('-3')).toBe('-3');
    expect(numberIn('1.2.3')).toBeNull();
    expect(numberIn('ten')).toBeNull();
  });
});

describe('Markdown on a card', () => {
  const html = (markdown: string) => {
    const element = document.createElement('div');
    element.innerHTML = cardMarkdown(markdown);
    return element;
  };

  it('opens links apart from the board, and keeps line breaks', () => {
    const element = html('See [the brief](https://example.com)\nthen ship');
    expect(element.querySelector('a')).toHaveAttribute('rel', 'noopener noreferrer nofollow');
    expect(element.querySelector('a')).toHaveAttribute('target', '_blank');
    expect(element.querySelector('br')).not.toBeNull();
  });

  it('runs nothing and lays nothing over the page', () => {
    const element = html(
      [
        '<script>alert(1)</script>',
        '<img src=x onerror=alert(1)>',
        '<a href="javascript:alert(1)" class="fixed" style="position:fixed;inset:0" id="root">x</a>',
        '[y](javascript:alert(1))',
        '<form action="https://evil.example"><input type="password" name="p"><button>Go</button></form>',
        '<iframe src="https://evil.example"></iframe>',
        '<svg><animate onbegin=alert(1)></svg>',
      ].join('\n\n'),
    );
    expect(
      element.querySelector('script, form, button, iframe, svg, style, input[type=password]'),
    ).toBeNull();
    for (const each of element.querySelectorAll('*')) {
      for (const { name, value } of each.attributes) {
        expect(name).not.toMatch(/^on|^style$|^class$|^id$/);
        expect(value).not.toMatch(/javascript:/i);
      }
    }
  });

  it('shows a mention by its name, and a task as a box nobody can press', () => {
    const element = html('@[Kai *K*](user:7) look\n\n- [x] Done');
    expect(element.textContent).toContain('@Kai *K*');
    expect(element.querySelector('input')).toBeDisabled();
  });
});
