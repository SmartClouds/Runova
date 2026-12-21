# E181 One-time codes in the core and on the desktop

Milestone: standalone (Vault). Depends on: E48, E77.

## Goal

The Vault has stored an authenticator key on login entries since E48 (`totpSecret`), but nothing ever
turned it into a code. This epic adds the code maths, once in Rust for the phones and once in
TypeScript for the desktop, held together by shared vectors, and shows a live code with a countdown
and a copy button in the desktop's Vault.

It is the first of five epics (E181 to E185) that make Runova an authenticator like Google or
Microsoft Authenticator, with codes synced to every device and shareable with a team.

## Design

- A code is a `login` entry whose `totpSecret` holds a full `otpauth://` link. A bare base32 key
  keeps working with the usual defaults (SHA-1, 6 digits, 30 seconds). No new entry type, so older
  desktops read entries made on a phone.
- `packages/protocol/test-vectors/otp-v1.json` holds:
  - RFC 4226 (HOTP) and RFC 6238 (TOTP) cases for SHA-1, SHA-256 and SHA-512, with 6, 7 and 8 digits;
  - `otpauth://` links to read, with what they mean, and links that must be refused;
  - Google Authenticator exports (`otpauth-migration://offline?data=`).
- Rust: `apps/mobile/core/crates/otp`. TypeScript: `packages/core/src/vault/otp.ts`. Both replay the
  whole file.
- Reading is strict. Only `totp` and `hotp`, SHA1, SHA256 or SHA512, 6 to 8 digits, a period of 1 to
  300 seconds, a key of 10 to 128 bytes, a label and issuer of at most 200 characters with control
  characters taken out, a counter that fits 64 bits, and an export of at most 64 KB whose lengths are
  checked before anything is cut. Anything else is refused with a plain reason.
- Desktop: the key stays in the main process. `vault:otpCode` answers `{ code, next, period,
  validUntil }` for an entry, only while the Vault is unlocked. The renderer never gets the key for a
  code.
  - The detail pane shows the code as `123 456` with a ring that empties as the period runs out, the
    next code when there are 5 seconds left, and a copy button. Revealing the key stays where it was.
  - The list marks entries that have a code.
  - The entry dialog checks the key as it is typed and shows the code it gives.

## Tasks

- [x] T1 `otp-v1.json`, with hostile cases
- [x] T2 The Rust `otp` crate against the vectors, with property tests
- [x] T3 `otp.ts` against the vectors, with property tests
- [x] T4 `vault:otpCode` in the main process, preload and the IPC contract
- [x] T5 The live code in the detail pane, the list mark, the dialog's check
- [x] T6 Pictures of the pane, polished, and the help article

## Acceptance

- [x] AC1 Rust and TypeScript give the same codes and read the same links the same way
- [x] AC2 A hostile link or export is refused without a crash or a hang
- [x] AC3 The desktop shows a live code for an entry with a key, and copies it
- [x] AC4 The renderer never receives the key to show a code

## Status

Built test-first. `otp-v1.json` (109 TOTP, 14 HOTP, 57 links read, 7 written, 13 exports) is made by
`packages/protocol/scripts/otp-vectors.mjs`, which checks every code against the RFC 4226 and RFC 6238
tables before it writes the file. Rust and TypeScript replay all of it, plus round trips of every
name and junk that must never throw or take long. The desktop shows the code in the detail pane and
copies it from the list row. Its pictures were checked in dark and light, and the existing Vault e2e
still passes.

## Decisions worth knowing

- An account holding a colon with no issuer is written as `:account`, or it would read back as an
  issuer and an account.
- A Google Authenticator export keeps the codes Runova can use and counts the rest as skipped (MD5, a
  key out of bounds, an unknown type), rather than refusing the whole export.
- The key check under the key field is a status named "Key check", not "Authenticator key check":
  label searches match by substring, so the longer name also matched the key field itself.

## Security review

A review of the whole diff found nothing critical and these, all fixed before the commit, each
with a test:

- Showing a code reset the idle timer, so a code left on screen kept the Vault open for good. Only
  copying a code counts as use now.
- Next code read the entry outside the Vault's write queue, so two quick presses could show one
  code twice and a save in between could be lost. The counter now moves inside the queue and the
  code comes from the counter that press saved.
- A synced copy could move an HOTP counter back and bring used codes back. When both copies hold
  the same key and settings the higher counter is kept, on both sides (`merge` vectors).
- A counter code's next code is no longer sent to the window.
- TypeScript upper-cased Unicode (`ı` to `I`, `ß` to `SS`) where Rust refused it; keys are now
  checked as ASCII first. The list of characters taken out of names grew (soft hyphen, joiners,
  fillers, separators, invisible operators, tag characters) and is the same on both sides. A byte
  order mark at the start of an exported name is dropped in Rust as the browser does.
- Reading a pasted link with many thousand parameters was quadratic in Rust. The base64 text of an
  export is wiped after decoding.

