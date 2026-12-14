import type { BoardCard, CardComment, CardDetail } from '../src/shared/boards/model';
import { aBoard, aCard, aContent, aList } from '../src/shared/boards/testing';

/**
 * The made-up Northwind team's board for the website's screenshots (E146): the launch of a new
 * storefront, with dates around today so nothing in the picture is months old.
 */

const DAY = 24 * 60 * 60 * 1000;
const at = (days: number, hour = 15): string => {
  const date = new Date(Date.now() + days * DAY);
  date.setUTCHours(hour, 0, 0, 0);
  return date.toISOString();
};

const [DANA, PRIYA, TOM] = [54, 52, 53];
const [DESIGN, SHOP, CONTENT, BUG] = [1, 2, 3, 4];
const [IDEAS, WEEK, DOING, REVIEW, DONE] = [11, 12, 13, 14, 15];
const PRIORITY = 21;
/** The card that the second picture shows open. */
export const OPEN_CARD = 106;

type Extra = Partial<Omit<CardDetail, 'card'>> & { comments?: CardComment[] };

export function demoBoard(me: { id: number; displayName: string }) {
  const priority = (value: string) => [{ fieldId: PRIORITY, value }];
  const rows: [number, number, string, Partial<BoardCard>][] = [
    [101, IDEAS, 'Gift cards at checkout', { labelIds: [SHOP], votes: 5 }],
    [
      102,
      IDEAS,
      'Show stock per store on the product page',
      { labelIds: [SHOP, DESIGN], votes: 3 },
    ],
    [103, IDEAS, 'A short film about the workshop', { labelIds: [CONTENT], comments: 2 }],
    [
      104,
      WEEK,
      'Write the launch email',
      {
        labelIds: [CONTENT],
        memberIds: [PRIYA],
        dueAt: at(1),
        checklistItems: 4,
        checklistDone: 1,
      },
    ],
    [
      105,
      WEEK,
      'Photos for the winter collection',
      {
        coverColor: 'orange',
        labelIds: [CONTENT],
        memberIds: [TOM],
        dueAt: at(3),
        attachments: 12,
      },
    ],
    [
      108,
      WEEK,
      'Translate the shipping page to Dutch and German',
      { labelIds: [CONTENT], memberIds: [DANA], dueAt: at(4), hasDescription: true },
    ],
    [
      OPEN_CARD,
      DOING,
      'Checkout in one page',
      {
        ...{ coverColor: 'purple', labelIds: [SHOP, DESIGN], memberIds: [me.id, DANA] },
        ...{ startAt: at(-3), dueAt: at(2), fields: priority('high') },
      },
    ],
    [
      107,
      DOING,
      'Apple Pay fails on older iPhones',
      {
        labelIds: [BUG, SHOP],
        memberIds: [TOM],
        dueAt: at(-1),
        comments: 6,
        fields: priority('high'),
      },
    ],
    [
      109,
      REVIEW,
      'New home page header',
      {
        ...{ labelIds: [DESIGN], memberIds: [PRIYA, me.id], dueAt: at(1), attachments: 3 },
        ...{ comments: 4, checklistItems: 5, checklistDone: 5 },
      },
    ],
    [
      110,
      REVIEW,
      'Return an order without an account',
      { labelIds: [SHOP], memberIds: [DANA], comments: 1 },
    ],
    [
      111,
      DONE,
      'Move the product pictures to the new host',
      { labelIds: [SHOP], memberIds: [TOM], dueAt: at(-2), completedAt: at(-3) },
    ],
    [
      112,
      DONE,
      'Pick the colors for the winter theme',
      {
        coverColor: 'sky',
        labelIds: [DESIGN],
        memberIds: [PRIYA],
        dueAt: at(-4),
        completedAt: at(-4),
      },
    ],
  ];
  const person = (userId: number, displayName: string, teamRole = 'member') => ({
    ...{ userId, displayName, teamRole, boardRole: null, access: 'write' as const },
  });
  const label = (id: number, name: string, color: string) => ({
    ...{ id, name, color, boardId: 1, position: id, revision: 1 },
  });
  const content = aContent({
    board: aBoard({
      teamName: 'Northwind',
      name: 'New storefront',
      background: 'runova',
      starred: true,
    }),
    lists: [
      aList(IDEAS, { name: 'Ideas' }),
      aList(WEEK, { name: 'This week', color: 'blue' }),
      aList(DOING, { name: 'Doing', color: 'purple', wipLimit: 3 }),
      aList(REVIEW, { name: 'Review', color: 'yellow' }),
      aList(DONE, { name: 'Done', color: 'green' }),
    ],
    labels: [
      label(DESIGN, 'Design', 'purple'),
      label(SHOP, 'Shop', 'blue'),
      label(CONTENT, 'Content', 'yellow'),
      label(BUG, 'Bug', 'red'),
    ],
    fields: [
      {
        ...{ id: PRIORITY, boardId: 1, name: 'Priority', type: 'select' as const, onCard: true },
        options: [
          { id: 'high', name: 'High', color: 'red' },
          { id: 'normal', name: 'Normal', color: 'gray' },
        ],
        ...{ position: 1, revision: 1 },
      },
    ],
    people: [
      { ...person(me.id, me.displayName, 'owner'), access: 'manage' },
      person(DANA, 'Dana Reyes'),
      person(PRIYA, 'Priya Shah'),
      person(TOM, 'Tom Becker'),
    ],
    cards: rows.map(([id, listId, title, over]) => aCard(id, { listId, title, ...over })),
  });

  const item = (
    id: number,
    text: string,
    done: boolean,
    assigneeId: number | null,
    due?: string,
  ) => ({
    ...{ id, checklistId: 1, text, position: id, assigneeId, dueAt: due ?? null },
    completedAt: done ? at(-1) : null,
  });
  const comment = (
    id: number,
    authorId: number,
    authorName: string,
    createdAt: string,
    text: string,
    reactions: CardComment['reactions'] = [],
  ): CardComment => ({
    ...{ id, cardId: OPEN_CARD, authorId, authorName, via: null, text, createdAt, editedAt: null },
    reactions,
  });
  const extras: Record<number, Extra> = {
    [OPEN_CARD]: {
      description:
        'Put the address, delivery and payment steps on **one page**, so a shopper sees the total before they type a card number.\n\n- Works without an account\n- The discount code stays in the cart\n- Keeps what was typed when a payment fails',
      checklists: [
        {
          ...{ id: 1, cardId: OPEN_CARD, name: 'Before we ship', position: 1 },
          items: [
            item(1, 'Address form with autofill', true, DANA),
            item(2, 'Delivery options with their prices', true, me.id),
            item(3, 'Keep the form when a payment fails', false, me.id, at(1)),
            item(4, 'Try it with a screen reader', false, PRIYA, at(2)),
          ],
        },
      ],
      relations: [
        {
          ...{ cardId: 107, kind: 'blocked-by', title: 'Apple Pay fails on older iPhones' },
          ...{ number: 107, boardId: 1, boardName: 'New storefront', listName: 'Doing' },
          ...{ completedAt: null, archivedAt: null },
        },
      ],
      watching: true,
      remindMinutes: 24 * 60,
      comments: [
        comment(
          2,
          DANA,
          'Dana Reyes',
          at(0, 7),
          'The delivery prices come from the API now, so the total is right from the start.',
          [{ name: 'thumbs-up', userIds: [me.id, PRIYA] }],
        ),
        comment(
          1,
          PRIYA,
          'Priya Shah',
          at(-1, 9),
          'I put the last mockups on the card. The button stays in view on a phone.',
        ),
      ],
    },
  };
  return { content, extras };
}
