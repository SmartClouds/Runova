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

- [ ] T1 `sync-record-v1.json`, written by a desktop test
- [ ] T2 The key ring and wire format in Rust, against the vectors and hostile cases
- [ ] T3 The routes client, pull and push with conflicts, against a fake server
- [ ] T4 The per-account store of keys and entries, and wiping it
- [ ] T5 The desktop reads an entry made by a phone
- [ ] T6 The website API lets a phone's session read and write its sync scopes

## Acceptance

- [ ] AC1 The phone opens what a computer sealed, and a computer opens what the phone sealed
- [ ] AC2 Nothing the phone sends holds an issuer, an account name or a key in the clear
- [ ] AC3 A hostile server can't make the phone run scrypt out of bounds or accept a moved record
- [ ] AC4 Signing out or leaving a team removes the keys and codes from the phone
