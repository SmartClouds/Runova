//! The core of the Runova Mail apps for Android and iOS (E163). It signs in to mail servers, keeps
//! the mail that was read, and hands the screens a whole view each time something on them changed.

pub mod accounts;
pub mod engine;
pub mod find;
pub mod http;
pub mod secure;
pub mod session;
mod sign_in;
pub mod view;

uniffi::setup_scaffolding!();

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error, uniffi::Error)]
pub enum CoreError {
    #[error("the app core could not start")]
    StartFailed,
}
