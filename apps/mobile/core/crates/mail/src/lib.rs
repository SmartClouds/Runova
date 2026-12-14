//! The core of the Runova Mail apps for Android and iOS (E163). It signs in to mail servers, keeps
//! the mail that was read, and hands the screens a whole view each time something on them changed.

pub mod accounts;
pub mod acts;
pub mod api;
pub mod compose;
pub mod db;
pub mod engine;
pub mod find;
pub mod html;
pub mod http;
pub mod letter;
pub mod letters;
pub mod mailbox;
pub mod news;
pub mod people;
pub mod push;
pub mod query;
pub mod rich;
mod search;
pub mod secure;
pub mod session;
pub mod settings;
mod sign_in;
mod sync;
pub mod view;

uniffi::setup_scaffolding!();

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error, uniffi::Error)]
pub enum CoreError {
    #[error("the app core could not start")]
    StartFailed,
}
