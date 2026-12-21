//! The phone's own client of the account's end-to-end encrypted sync (E182), so the Vault's codes
//! live on the phone, work offline and reach the account's other devices and its teams. The format
//! is the desktop's, pinned by `packages/protocol/test-vectors/sync-record-v1.json`.

pub mod client;
pub mod keyring;
pub mod store;
pub mod strength;
pub mod vault;
pub mod wire;
