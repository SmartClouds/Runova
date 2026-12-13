# E146 Boards: the website page, the texts, and the last checks

Milestone: standalone (Boards). Depends on: E138 to E145, E40 (the website).

## Goal

Someone who never heard of Boards finds out what it does, what it costs and what happens with their words. And the
two promises that matter most, that a closed board stays closed and that a big one stays quick, are held by tests
that also cover what is added later.

## Design

- **A features page of its own.** `/features/boards`, with two pictures of the real app. They come from the same
  opt-in run as all the others, with a made-up team and dates around today. The help article (E143) points to it.
- **Plain about privacy.** The server can read a board by design, so the features page, the help article and the
  privacy policy all say so, and what it means: no passwords on a card. The
  policy also says what a share link shows, what stays when an account is deleted, and how long a rule's log is kept.
  A test compares that number with the API's.
- **Every door.** One test asks the app for all its routes into a board and tries each one as someone outside the team
  and as a teammate who is not on a private board. All of them answer that there is no such thing. Someone who may
  only read is refused every change. A route that is added later is tried without anyone thinking of it.
- **A thousand cards.** Reading a board, what changed on it, a search and a move are counted in database commands,
  not in seconds, so the test says the same on a busy machine. More cards never mean more commands.

## Tasks

- [x] T1 The features page, its place in the spec of the website, and the two pictures.
- [x] T2 README, and the phone in the help articles.
- [x] T3 The privacy policy and its summary.
- [x] T4 The test that tries every route.
- [x] T5 The test with a thousand cards.

## Acceptance criteria

- AC1 `/features/boards` is in the features index and the sitemap, and its help article links back to it.
- AC2 The privacy policy says who can read a board, and its periods are the ones the API keeps.
- AC3 No route answers anyone who may not see the board with anything but 404, or a reader's change with anything
  but 403, and the board is the same afterwards.
- AC4 Opening a board of 1,000 cards takes as many database commands as one of two.

## Tests

- `featuresContent.test.ts`, `featurePages.test.ts` and `privacyPage.test.ts` on the website.
- `BoardDoorsTests` and `BigBoardTests` in the API.

## Implementation notes

- The pictures: `RUNOVA_WEBSITE_SHOTS=1 pnpm --filter desktop test:e2e websiteShots -g boards`. The shot signs the
  demo app in to a fake website, so it is the last one of the run.
