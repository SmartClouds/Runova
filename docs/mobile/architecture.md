# Runova mobile: architecture

The mobile app manages a person's computers from a phone: see them, connect, and work with
projects, CLIs, git, usage, Vault, Remote, Deploy, Monitoring, Pipelines, notifications, account,
sessions and teams. It replaces the Expo screen remote. Epics E66 to E84 deliver it.

## Decisions

| Topic | Decision |
|---|---|
| Shared code | A Rust core, reached through UniFFI |
| UI | Kotlin with Jetpack Compose, and SwiftUI. A custom component kit on both, no Material or Cupertino components |
| iOS builds | On the Mac mini runner, with a paid Apple account |
| Phone access | Approve once at the computer. The computer pins the phone's key and grants scopes: `terminal`, `git`, `vault`, `deploy`, `ops`, `control`, `files`. Revocable from either side |
| Push | FCM and APNs with one short line such as "Deploy failed on prod". Never terminal output or secrets |
| Website | Stays silent about the mobile app (`docs/epics/40-website.md`). Phones appear as "Runova app" with a generic device name |
| Realtime | SignalR for presence, signaling and notifications. Data goes peer to peer over a WebRTC data channel, then falls back after 8 s to the end-to-end encrypted relay, as remote desktop does |
| Reconnect | No server resume token. PTYs survive on the desktop and a trusted phone skips the prompt, so coming back from the background opens a fresh link and resubscribes |
| Data routing | Device data goes through the connected computer. Account, sessions, teams, directory, cloud monitors and notifications go straight to the server |

## Layout

```
apps/mobile/
  core/            Cargo workspace (no package.json, so pnpm -r ignores it)
    protocol       message types, link framing, conformance vectors
    crypto         Ed25519/X25519/HKDF handshake, relay AES-GCM, zeroized secrets
    signalr        hand-written JSON hub protocol on tokio-tungstenite
    api            REST client, PKCE sign-in, single-flight refresh rotation
    link           peer to peer then relay state machine behind a PeerTransport trait
    rpc            management client, subscriptions, flow control
    transfer       sending and receiving files over a link, resumable and checked (E113)
    term           VT parser and capped cell grid
    store          one state machine per screen, emits view state
    ffi            UniFFI surface, the only crate native code sees
    mail           the whole core of Runova Mail, with its own UniFFI surface (E163)
  android/         Gradle, Kotlin, Compose
    app            Runova
    mail           Runova Mail
    design         the kit both are drawn with: components, tokens, fonts
    platform       what both ask of Android in the same way, such as sealed storage
  ios/             XcodeGen project.yml (no hand-edited pbxproj), SwiftUI
    Runova, RunovaMail   the two apps. `Runova/Design` is the kit of both, and `Platform` is shared
  design/          generated tokens, icon list, logos, shared view-state fixtures
```

Runova and Runova Mail are two apps in two store entries. Neither carries the other's code: each has
a Rust library of its own, and what they share is the kit and the small crates below the cores.

Rust owns the logic and native code draws. A screen renders a view state from `store` and sends
intents back, so behavior is the same on both OS and almost all of it is tested with `cargo test`.

## Management RPC

- Contract in `packages/protocol/src/manage.ts`, vectors in `test-vectors/manage-v1.json`, read by
  both Vitest and `cargo test`, the same way `anywhere-v1.json` is.
- Runs over the existing `runova-link` under a new `manage` intent. The host advertises `manage/1`;
  an older desktop shows "Update Runova on this computer".
- Text frames carry JSON calls, binary frames carry terminal bytes.
- An explicit allowlist, not a proxy over the IPC handlers. Handlers call existing services
  directly.
- Every method declares a scope and a risk level and is audited on the computer, reusing the AI
  Access machinery in `apps/desktop/src/main/aiAccess/`, because the `senderFrame` guards do not
  apply on this path.

## Writing to a terminal

- The box under a terminal grows with its text, and one tap opens it to the whole screen. Both hold
  the same text. Enter sends from the small box and starts a new line on the whole screen.
- `terminal_send` in `attachments.rs` turns a message into what is typed. A short line is typed as
  keys, because a CLI's yes or no question does not take a paste. Anything longer goes in as a
  bracketed paste when the program asked for those, with Enter a moment later.
- Photos and files go to the computer as soon as they are picked (`terminals.attachOpen`, then
  `terminals.attachWrite` a part at a time), up to 25 MB each and 10 with a message. The computer
  keeps them in `phone-files` in its data folder for a week and answers with the path, quoted for
  the terminal's shell. That path is typed after the text, which is how a CLI takes a file.
- The name of a file is cut down to letters, digits, dots and dashes on the computer, since it ends
  up on a command line.
- Picking can outlast the link to the computer. What was attached waits in the core and goes on
  once the same terminal is open again.

## A CLI as a chat

- The computer reads the conversation from what the CLI writes down, with the same readers as the
  desktop's chat, and sends it with `terminals.chat`. `terminals.list` says which CLIs have one, so
  a phone with an older computer shows no switch.
- Each event has a number and the items that changed. The first one holds the newest 120 items. A
  slow link drops events, so the phone follows again when a number is missing.
- `chat.rs` in the core keeps the conversation. `keep_chat` runs before every publish and opens or
  closes the chat to match the open terminal, the list and the way last chosen, which is kept in the
  secure store.
- A message is still typed into the terminal behind the chat. It shows as on its way until the CLI
  has written it down.
- The terminal goes on reading behind the chat but sends no screens to the page until it is back.

## Copying from a terminal

- A terminal's page draws one screen that keeps changing, so nothing on it can be selected.
  `terminal_copy` puts all its text, history included, in `TerminalView::copying` with wrapped lines
  joined again, and the page shows that in the system's own text view while the terminal rests.

## Same UI on both OS

- Kotlin and Swift tokens are generated from `apps/desktop/src/renderer/src/index.css`, with a
  drift test.
- Inter and JetBrains Mono are bundled on both, and the FontAwesome solid icons come from one
  generated set.
- Navigation chrome comes from the kit, so it is the same on both.
- The same fixture states render to screenshots on each OS. CI runs these tests but keeps no
  pictures: to compare Android with iOS, run them on your machine and look at both. The iOS tests
  write theirs to `SNAPSHOT_OUTPUT` (the temp folder when unset).
- Things the OS owns still differ: status bar, keyboard, system back gesture and how system
  notifications look.

## The back key on Android

The phone's back key and the back gesture do what the arrow on the page does. Without that,
Android closes the app from any page, since it only knows the activity.

- The kit does it. `RunovaTopBar` with an `onBack` and `RunovaSheet` register their own
  `BackHandler`, so a page or a sheet built on them needs nothing more. A modal drawn by hand (a
  scrim and a card) needs a `BackHandler` that does what a tap beside it does.
- Android asks the handler that was composed last. A sheet, a selection mode or a process list
  inside a page is composed after the page's bar, so the key reaches it first. Put a `BackHandler`
  of your own after the bar, never before it, or the bar's plain "leave" wins.
- From any tab but the first, the key goes to the first tab (Systems, or Projects on a computer).
  Only from there does it leave a page or the app: on a computer it disconnects, like the arrow.
- The intro turns back a page, and a file offer is turned away by the key, as it is by silence.
- `BackKeyTest` in `design` and in `app` holds these rules. A page with an arrow and no handler is
  the bug to look for.

## Errors on screen

- Every error the screens get goes through `failures.rs` in the core. Text written for a
  developer (URLs, OS error codes, parser positions, library names) never reaches the user: a
  network failure becomes "No connection", a 5xx from the website becomes "Runova is having
  trouble", and anything else that looks like code becomes a plain "That didn't work". A refusal
  already in plain words is kept.
- The engine rewrites `error`, the connection's error and the remote screen's error just before
  it publishes the view. Errors on a screen's own record (a form's `error`, say) are its own
  module's job to word well.
- `describe_failure` gives the kind, title and words, and the native `FailureCard` draws them with
  an icon per kind, a close button (`dismiss_error`) and, for a network or server failure, Try
  again. Once Runova answers again a "No connection" error clears by itself.

## Memory

Budgets, measured as Android PSS and iOS phys_footprint: connected and idle 120 MB, terminal open
150 MB, remote screen 300 MB. E72 calibrates them from the empty shell; after that they only go
down.

- A small tokio runtime (2 workers), bounded channels everywhere, one live computer link at a time.
- Scrollback capped at 2000 lines for the focused terminal only. Others are dropped and fetched
  again from the host snapshot.
- Grid deltas cross FFI as compact bytes, not per-cell objects. Status streams run only while
  visible.
- The host computes git diffs and caps their size. The phone never loads two full file versions.
- Video goes to hardware decoder surfaces, created on open and released on close.
- The link closes 30 s after going to the background and push takes over. `onTrimMemory` and memory
  warnings call `core.trim()`.

## Coming back to the app

The person returns to the screen they left, whether the phone was locked for a minute or the system
ended the app.

- `place.rs` in the core notes the tab, the computer, the project and the pages open over it
  (a terminal, a diff, a task, a server's logs, a board and so on) with every view, and writes them
  to the secure store when they change. It keeps ids and paths only: no text, no secrets, and never
  an open Vault entry.
- The link is still let go after 30 s. The computer stays on show as being reached, and once it is
  up the pages open one at a time, each after the list it is opened from has been read. A page that
  is gone is skipped, and anything the person opens themselves stops the rest.
- Native code asks `savedPlace()` for the tab before the first view and reports each change with
  `showTab()`. Leaving the computer, switching accounts and signing out clear the place.
- Three starts in a row that never reach the background give the place up, so a page that ends the
  app can not lock the person out of it.
- On Android, half-typed text and scroll positions come back too, from saveable state kept above the
  lock and the connection screen. On iOS they do not.

## Phone security

The identity seed is wrapped by Android Keystore or iOS Keychain. TLS only, no cleartext. Vault
screens block screenshots and hide in the app switcher. Vault reveal needs biometrics on the phone
and is audited on the computer. The host's audit log is visible on the desktop.

An optional app lock (E106) covers the whole app with a passcode or password, kept as an scrypt
hash in the secure store. Biometrics can open it instead, with biometrics only (never the phone's
PIN), and stop being trusted when a face or finger is added. Wrong codes earn growing waits that
survive a restart. While a passcode is set the app hides in the app switcher, and while locked
nothing behind the lock is drawn. It can also lock whenever the phone does: native code reports
`phone_locked`, and the core acts on it when the user asked for that.

## Several accounts

The phone can hold several accounts (E118), with one in use at a time: only that one has the hub,
the feed and a computer link. The identity seed, device id, seal key, pinned keys, passcode lock,
recovery phrases and settings belong to the phone and are shared by every account. Tokens, the
systems list, the account screens and the push registration belong to an account. The core keeps
an index under `accounts` and each account's tokens under `tokens:{id}`; a sign-in waits in
`tokens:pending` until the website says whose it is. Every account registers the push token with
its own tag, so pushes say whose they are and a tap switches to the right account.

## Demo mode

The demo (E119) lets store reviewers and anyone curious try every screen without an account or a
computer. The QR code on the website's `/demo` page holds that page's own address, and the app's
scanner treats `{site}/demo` as the demo code. The website answers the `demo` grant with stateless
`rdm1.` tokens and serves the account screens from mock data, keeping nothing. In the core,
`demo::DemoSwitch` stands between the engine and the live hub, feed and links: while the account in
use has a demo token, it hands out an in-app hub and memory links that reach a pretend computer
(`ffi/src/demo/`). That computer runs the real handshake with a fixed key, answers management calls
from `demo/answers/*.json`, shows `demo/screen.jpg` on the remote screen and throws away files sent
to it. A test fails when the app calls a method the demo does not answer.

## Teams of agents

The runs of the orchestrator live on the computer (E169 to E172). It sends finished views through `teams.*` methods
under the `tasks` scope: the words are the desktop window's own, and the timeline comes as places from 0 to 10,000. Two
files keep the sides together, both written by the desktop's tests: `packages/protocol/test-vectors/teams-v1.json`,
which the core's tests read, and the demo's `answers/teams.json`.

- A view carries a mark of what there is to decide. Approving and landing send it back, so a yes never goes to a plan
  or to work that changed since.
- Words on their way when the link ends stay in the core until they arrive or are thrown away, and go with the account.
- What is open is a stack in the core (task, log, form for a new team, run), and `teams_back` leaves the top one, so
  both phones go back the same way.
- `demo_teams_sample` draws every screen on a fixed day, for the pictures of both apps.

## Boards

The boards of the account's teams (E144) come straight from the server, like the inbox, so they need no computer. Native
code sends one `BoardIntent` and draws `AppView.boards`, which holds only what is on show. Changes are drawn at once over
what the server said last, and undone with its reason when it refuses. Dates, filters, places, calendar weeks, timeline
lanes, numbers and sentences are the website's own, written again in Rust and held to the TypeScript by
`packages/protocol/test-vectors/boards-logic-v1.json`. In the demo the boards are a small server inside the app.

## Authenticator

The Vault's one-time codes (E181 to E185) live on the phone itself, so they work offline and with no computer on. The
phone is a client of the account's end-to-end encrypted sync, like a computer, for the `vault-entries` collection only
(`crates/sync`). Its key ring and record format are the desktop's, held together by
`packages/protocol/test-vectors/sync-record-v1.json`, which a desktop test writes with the desktop's own code. Codes are
worked out by `crates/otp`, held to `packages/core` by `otp-v1.json`.

- Only entries with an authenticator key are kept, each whole (password included) so an edit sends everything back.
  They and the scope keys sit in the secure store under `vault-sync:{account}`, which every sign-out removes with the
  account's tokens. A scope the server no longer lists (someone removed from a team) takes its keys and codes with it.
- Entries travel only sealed whole under the scope's current key; with no key the phone sends nothing. A record opens
  only at the place it was asked for, one that does not is refused and the last good copy stays, and a key version or
  epoch going back is refused. The server's scrypt settings are checked against the desktop's bounds before scrypt
  runs, and every answer is capped in size before it is read.
- An HOTP counter never goes back: when two copies of an entry meet, the higher counter is kept, on both sides.
- The Codes page (`ffi/src/authenticator/`, `Section::Codes`, `AppView.codes`) needs no computer. Network work runs
  on a copy of the state, one job at a time, and changes made meanwhile are done again on the copy when it returns; a
  job that ends after the account changed is dropped. Codes are drawn at each publish and the core wakes itself at the
  next rollover while the page shows; native code animates the ring from `valid_until_ms`.
- A key reaches native code only after the phone's check, in `codes.revealed`, which closes after 60 seconds, when the
  page or the app is left, and is wiped from the old view at each publish. Deleting needs the check and a yes. A
  scanned QR code that is not an `otpauth` link or a Google export is said not to be a sign-in code and is never opened.
- On Android (`ui/Authenticator.kt`) the ring and the next code are drawn from `valid_until_ms` and the clock at draw
  time (`LocalCodeClock` in tests). The Codes page keeps FLAG_SECURE on, a key or delete asks for strong biometrics
  only, and a copied code is marked sensitive and cleared after a minute. A computer's Vault page has a Passwords and
  Codes switch that shows the same account codes.
- On iOS (`UI/Authenticator.swift`) each card redraws from a `TimelineView` (`codeClock` in tests). Keys and deleting
  ask for Face ID or Touch ID with no passcode fallback, a copied code is local-only and expires after a minute, and
  the app switcher shows a cover while codes are on show.

## Tests

Work is test-first: every epic starts with failing tests.

| Layer | Tools | Proves |
|---|---|---|
| Rust | `cargo test`, `clippy`, `llvm-cov` floors | All logic and state machines |
| Wire | Shared vectors in Vitest, Cargo and .NET | All implementations agree |
| Server | xunit integration tests, mapper unit tests | Hubs, auth, push, trust rules |
| Desktop | Vitest, `ipcContract`, Playwright | Bridge, scopes, audit, approval dialog |
| Android | JUnit, Compose tests, Roborazzi | Screens against fixtures |
| iOS | XCTest, swift-snapshot-testing | The same fixtures |
| Parity | Android and iOS screenshots, compared by hand on a developer's machine | Same UI on both |
| End to end | One Maestro flow set on both OS against a fake host, plus real desktop interop | Same behavior, real connectivity |
| Memory | Soak tests with budgets on each OS | Budgets hold over time |

## Known limits

- The old app's offline LAN mode is gone. QR pairing is dropped, so the phone needs internet for
  signaling even on the same network as the computer. ICE still picks the direct LAN path for data.
  From Android 17 that path needs the local network permission, which the app asks for on connect.
  Without it the phone uses the relay.
- Device features need the computer online with Runova running. Agent-only computers offer the
  remote screen only.
- No TURN, by design. Many mobile networks land on the relay, which is fine for RPC and terminals;
  the remote screen there usually means JPEG tiles.
