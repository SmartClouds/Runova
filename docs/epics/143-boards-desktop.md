# E143 Boards in the desktop app

Milestone: standalone (Boards). Depends on: E141 and E142 (the boards on the website), E48 (the account).

## Goal

Everything the website does with boards, inside the app, where the rest of the work is: the home, a board
in its five views, the card, My work, search, automation, sharing, import and export. It looks like the app,
follows its themes, is found from its command palette, and hears of changes over the connection the app
already has.

## Design

- **One source for both.** The website and the app are both React with the same tokens, so the boards are drawn by
  the same files: `apps/desktop/src/shared/boards/ui`. The plan had each client draw its own. With some twelve thousand
  lines that would mean writing, testing and fixing everything twice, so this replaces that part of it.
- **A kit for each app.** What differs comes from `@boards-kit`, a module each app has its own of: buttons, fields,
  dialogs, menus, icons, toasts, Markdown, links, the address, files, the server and the live
  connection. The app's kit is built from the app's own parts, so a board's dialog is the app's dialog. The shared
  files import nothing else but React and the drag library.
- **The server is asked by main.** The page has no token and no network. `boards.request` in main takes a method, a
  path and a body, lets only the board routes through, and answers with a value or a problem, never an exception.
- **Files.** Pictures come from the app's own `board-file:` scheme, which main fills from the server with the account's
  token. A download asks where to save. An upload goes to main as bytes, with the server's own limits checked first.
- **Live.** The notifications hub of dependency alerts is already open while signed in, and `BoardChanged` is passed on from
  it. When it was away, the page reads what changed.
- **One thing to know about aliases.** A bundler that reads `tsconfig.json` goes by the one next to the importing file,
  and the shared files lie beside the app's. So the website names `@boards-kit` in its Vite config, and its tests fail
  when that is missing.
- **Where it is.** "Boards" in the menu, `/boards`, `/boards/work`, `/boards/search` and `/boards/:id`. The address
  has the view, the filter and the open card, so going back works and the last page opens again.
- **Signed out** it says what boards are and offers to sign in.

## Tasks

- [x] T1 Move the website's board components to the shared folder, behind the website's kit. Nothing changes there.
- [x] T2 Main: the request gate, files, the picture scheme, live changes.
- [x] T3 The app's kit.
- [x] T4 Pages, menu, command palette, notices that open their card.
- [x] T5 Light theme and the app's other themes.
- [x] T6 Browser tests of the real app, screenshots, a polish pass.

## Acceptance criteria

- AC1 Every feature of E141 and E142 except the page of a share link works in the app.
- AC2 The page can reach only board routes, and no token ever gets to it.
- AC3 A card moved on the website moves in the app within about a second, and the other way round.
- AC4 Text on a board reads at 4.5:1 in every theme of the app.
- AC5 The website's tests pass with no change but where they import from.

## Tests

- The website's component tests now also cover the shared files. In the app: unit tests of the request gate with
  hostile paths, the picture scheme, uploads, downloads and the live connection; component tests of the kit and the pages; an
  end-to-end test against a local server that has boards and a hub.
- By hand: the real app against a local copy of the website. A card added on the website was on the app's board within
  0.2 to 1.2 seconds, and every page was looked at in the dark and the light theme.
