//! What native code sees of the Rust core, and the only crate UniFFI generates bindings for.

use runova_api::auth::{AuthError, DeviceInfo, begin_sign_in, read_callback};
use runova_crypto::handshake::os_random;
use thiserror::Error;

pub mod account;
pub mod accounts;
pub mod agents;
pub mod app_lock;
pub(crate) mod app_lock_view;
pub mod attachments;
pub mod authenticator;
pub mod backend;
pub mod boards;
pub mod chat;
pub mod chat_view;
pub mod clis;
pub mod cloudflare;
pub(crate) mod cloudflare_view;
pub mod core;
pub mod dashboard;
pub mod demo;
pub mod deploy;
pub mod encryption;
pub mod engine;
pub mod errors;
pub mod failures;
pub mod frames;
pub mod git;
pub mod git_branches;
pub mod git_history;
pub mod git_more;
pub mod git_pr;
pub mod git_review;
pub mod git_tools;
pub mod host;
pub(crate) mod labels;
pub mod monitors;
pub mod notifications;
pub mod ops;
pub mod palette;
pub mod passkey;
pub mod place;
pub mod process_evidence;
pub mod project_page;
pub mod projects;
pub mod provider_sign_in;
pub mod qr;
pub mod receive;
pub(crate) mod receive_view;
pub mod recovery_phrases;
pub(crate) mod recovery_phrases_view;
pub mod remote;
pub mod secure;
pub mod send;
pub(crate) mod send_view;
pub mod ssh_guard;
pub mod status;
pub mod studio;
pub mod studio_tools;
pub mod tasks;
pub(crate) mod tasks_view;
pub mod teams;
pub(crate) mod teams_history;
pub(crate) mod teams_start;
pub(crate) mod teams_view;
pub(crate) mod terminals;
pub mod traffic;
pub(crate) mod traffic_view;
pub mod vault;
pub mod view;

uniffi::setup_scaffolding!();

#[derive(Debug, Error, Clone, PartialEq, Eq, uniffi::Error)]
pub enum CoreError {
    #[error("sign-in was declined in the browser")]
    SignInDeclined,
    #[error("that sign-in link is not valid")]
    SignInInvalid,
    #[error("the app core could not start")]
    StartFailed,
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct DeviceDetails {
    pub device_id: String,
    pub name: String,
    pub platform: String,
    pub app_version: String,
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct SignInLink {
    pub url: String,
    pub verifier: String,
    pub state: String,
}

#[uniffi::export]
pub fn core_version() -> String {
    env!("CARGO_PKG_VERSION").to_owned()
}

/// The link to open in the system browser, and what to keep until it comes back.
#[uniffi::export]
pub fn begin_phone_sign_in(site: String, device: DeviceDetails) -> SignInLink {
    let info = DeviceInfo {
        device_id: device.device_id,
        name: device.name,
        platform: device.platform,
        app_version: device.app_version,
    };
    let request = begin_sign_in(&site, &info, &mut os_random);
    SignInLink {
        url: request.url,
        verifier: request.verifier,
        state: request.state,
    }
}

/// The code from the link the browser came back with.
#[uniffi::export]
pub fn finish_browser_callback(url: String, expected_state: String) -> Result<String, CoreError> {
    read_callback(&url, &expected_state).map_err(|error| match error {
        AuthError::Declined => CoreError::SignInDeclined,
        _ => CoreError::SignInInvalid,
    })
}
