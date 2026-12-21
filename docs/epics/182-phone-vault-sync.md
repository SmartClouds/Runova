# E182 The phone's own sync for the Vault

Milestone: standalone (Mobile). Depends on: E48, E92, E108, E181.

## Goal

Until now the phone's Vault was only a window on a computer's Vault (E77), so it needed a computer on
and connected. To keep codes on the phone, offline, and on every other device of the account and of a
team, the phone becomes a client of the account's end-to-end encrypted sync for the `vault-entries`
collection, the same way a computer is.

## Design

- The format is the desktop's own (`main/account/keyring.ts`, `main/sync/wire.ts`). A desktop test
  writes `packages/protocol/test-vectors/sync-record-v1.json` from fixed keys and IVs at a low scrypt
  cost, and the core replays it:
  - unwrapping a scope key with the passphrase (scrypt, AES-256-GCM, AAD
    `runova-sync-key|{scope}|{version}|passphrase`) and with the recovery phrase (HKDF-SHA256);
  - sealing and opening a record (`v1.iv.tag.ciphertext`, AAD
    `runova-sync|{scope}|{collection}|{item}|{keyVersion}`) inside the payload `{ v: 1, shared: null,
    sealed }`.
- A new crate, `apps/mobile/core/crates/sync`, with the key ring, the wire format and a client for
  `GET /sync-scopes`, `GET /sync-scopes/{id}/keys/current`, `GET /sync-scopes/{id}/changes`,
  `POST /sync-scopes/{id}/records` and, only when the person asks, `PUT /sync-scopes/{id}/keys/current`.
  It uses the phone's account token, which the `Account` policy already admits.
- Scope keys and the entries that have a code live in the phone's secure store (Keystore or Keychain,
  this device only), per account. Entries without a code are dropped once read. An entry is kept
  whole, so an edit sends back everything it holds, password included, without ever drawing it.

## Security

- `vault-entries` only travels sealed whole. With no key the phone sends nothing.
- The scrypt settings from the server are checked against the desktop's bounds before scrypt runs.
- Sizes are capped before anything is parsed: a page of changes, a payload, a sealed record, an
  envelope.
- A record only opens with the place it was asked for. One that is changed, moved or swapped is
  refused and the last good copy stays.
- An older key version or epoch than the phone already knows is refused.
- Keys and entries are wiped from memory when dropped, and from the store on sign-out, when the
  account is removed, on "Forget codes on this phone", and when a scope is gone (someone removed from
  a team).

## Tasks

- [x] T1 `sync-record-v1.json`, written by a desktop test
- [x] T2 The key ring and wire format in Rust, against the vectors and hostile cases
- [x] T3 The routes client, pull and push with conflicts, against a fake server
- [x] T4 The per-account store of keys and entries, and wiping it
- [x] T5 The desktop reads an entry made by a phone
- [x] T6 The website API lets a phone's session read and write its sync scopes

## Acceptance

- [x] AC1 The phone opens what a computer sealed, and a computer opens what the phone sealed
- [x] AC2 Nothing the phone sends holds an issuer, an account name or a key in the clear
- [x] AC3 A hostile server can't make the phone run scrypt out of bounds or accept a moved record
- [x] AC4 Signing out or leaving a team removes the keys and codes from the phone

## Status

Built test-first in `apps/mobile/core/crates/sync`:

- `keyring.rs` and `wire.rs` replay `sync-record-v1.json`, which
  `apps/desktop/src/main/account/syncVectors.test.ts` writes with the desktop's own key ring: the
  passphrase and recovery unwraps (24 words, sloppy case and spacing, and the older base32 keys), records
  sealed and opened byte for byte, and every refusal (a bit changed, another item, scope, collection or
  key version).
- `client.rs` and `vault.rs` are tested against a fake server that keeps revisions as the website does.
  The tests cover pulling only the entries with a code, sending nothing without a key, unlocking by
  passphrase or phrase, sealed pushes that hold no name or key in the clear, whole entries sent back,
  conflicts kept for the person to pick, deletes both ways, the HOTP counter, refusing clear or moved
  records, downgrades and a new epoch, a scope that is gone, sharing (team first, then the delete), a
  Viewer, paging, oversized answers, and saving the state.
- `store.rs` keeps it per account in the secure store. The phone core's sign-out removes it with the
  account's tokens (`ffi/src/accounts.rs`, tested in `ffi/tests/accounts.rs`).
- The desktop takes in an entry made on a phone and lists it back unchanged
  (`sync/adapters/vaultEntries.test.ts`). The website lets a phone's session read and write its scopes
  and key (`DeviceTokensTests`).

Not yet wired: the app does not run this sync until E183 adds the authenticator state and its screens.

## Security review

A review of the crate found the format right and these, all fixed before the commit with a test
each (two of them checked by breaking the fix and seeing the test fail):

- A key version that went away and came back within an epoch, or a key made again under an old
  version, could have had the phone seal new entries under a key that is gone. Within an epoch the
  version may now only rise, a new epoch forgets every key of the old one, and only the key of
  exactly the listed version is used. After a new epoch the phone asks for the passphrase again.
- A feed that always said "more" kept a sync running; a sync now reads at most 200 pages per scope.
  Answers are read straight into fixed shapes, so junk fails at its first value. Ids the server
  could never give are dropped, the waiting and refused lists are capped, and entries are capped
  at 512 KB each and 16 MB per scope.
- A push answer counted for items it was not about. Only what was sent in that push counts now.
- `Debug` printed passphrases and whole entries; it names fields now and never shows values.
- Taking the other copy of a conflict could move an HOTP counter back; the higher counter is kept.
- Moving an entry to its own scope lost it, and a move deleted the old copy before the new scope
  had taken it. A move now waits until the new scope has the entry.
- Smaller: a copy no newer than the one held is ignored, a pending change that matches what
  arrives settles without a conflict, a conflict sealed with a key the phone lacks still shows,
  and a new epoch clears that scope's conflicts. scrypt runs off the async threads.

For E183: a sync still running when the account signs out must not save its state again, so the
save checks the account first. The server's clock offset is only ever shown as a warning.

