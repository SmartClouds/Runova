//! One account's calls to its mail server, with a token that is always good.
//!
//! The server changes the refresh token on every use and ends the session when an old one comes
//! back more than 30 seconds later. So one refresh runs at a time, the new pair is stored before
//! anybody uses it, and each refresh starts from what is stored: on iOS the notification extension
//! is another process that refreshes too.

use crate::accounts::{Tokens, load_tokens, remove_tokens, save_tokens};
use crate::http::{ANSWER_TIMEOUT, ApiError, Http, Payload, read};
use crate::secure::SecureStore;
use reqwest::Method;
use runova_signalr::client::hub_url;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::Mutex;

/// A token this close to its end is replaced before it is used.
const MARGIN_MS: i64 = 60_000;

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: String,
    pub email: String,
    pub display_name: String,
    pub must_change_password: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Granted {
    pub access_token: String,
    pub refresh_token: String,
    pub expires_at: i64,
    pub account: Account,
}

impl Granted {
    pub fn tokens(&self) -> Tokens {
        Tokens {
            access: self.access_token.clone(),
            refresh: self.refresh_token.clone(),
            expires_at: self.expires_at,
        }
    }
}

pub struct Session {
    pub account: String,
    base: String,
    http: Http,
    store: Arc<dyn SecureStore>,
    /// Held across a refresh.
    turn: Mutex<()>,
}

impl Session {
    pub fn new(account: String, base: String, http: Http, store: Arc<dyn SecureStore>) -> Self {
        Self {
            account,
            base,
            http,
            store,
            turn: Mutex::new(()),
        }
    }

    pub fn url(&self, path: &str) -> String {
        format!("{}/api/v1{path}", self.base)
    }

    pub fn hub_url(&self) -> String {
        hub_url(&self.base, "/hubs/mail")
    }

    fn stored(&self) -> Option<Tokens> {
        load_tokens(&*self.store, &self.account)
    }

    /// A token that works. `refused` is one the server just turned down.
    pub async fn token(&self, refused: Option<&str>) -> Result<String, ApiError> {
        let _turn = self.turn.lock().await;
        let tokens = self.stored().ok_or(ApiError::SignedOut)?;
        if refused != Some(&tokens.access) && now_ms() + MARGIN_MS < tokens.expires_at {
            return Ok(tokens.access.clone());
        }
        let granted: Result<Granted, ApiError> = self
            .http
            .json(
                Method::POST,
                &self.url("/auth/refresh"),
                None,
                &Payload::Json(json!({ "refreshToken": tokens.refresh })),
            )
            .await;
        match granted {
            Ok(granted) => {
                // Signed out while it was on its way.
                let now = self.stored().ok_or(ApiError::SignedOut)?;
                if now.refresh != tokens.refresh && now.expires_at > granted.expires_at {
                    // The other process asked too. Only the pair the server gave last is good.
                    return Ok(now.access.clone());
                }
                save_tokens(&*self.store, &self.account, &granted.tokens());
                Ok(granted.access_token)
            }
            Err(ApiError::Refused(problem)) if problem.status == 401 => match self.stored() {
                // The other process was faster, and what it stored is good.
                Some(now) if now.refresh != tokens.refresh => Ok(now.access.clone()),
                _ => {
                    remove_tokens(&*self.store, &self.account);
                    Err(ApiError::SignedOut)
                }
            },
            Err(error) => Err(error),
        }
    }

    /// One call, with one more try when the token turned out to be over.
    pub async fn bytes(
        &self,
        method: Method,
        path: &str,
        payload: Payload,
        timeout: Duration,
    ) -> Result<Vec<u8>, ApiError> {
        let url = self.url(path);
        let token = self.token(None).await?;
        let first = self
            .http
            .send(method.clone(), &url, Some(&token), &payload, timeout)
            .await;
        match first {
            Err(error) if error.is("unauthorized") => {
                let token = self.token(Some(&token)).await?;
                self.http
                    .send(method, &url, Some(&token), &payload, timeout)
                    .await
            }
            other => other,
        }
    }

    pub async fn call<T: DeserializeOwned>(
        &self,
        method: Method,
        path: &str,
        body: Option<Value>,
    ) -> Result<T, ApiError> {
        let payload = body.map_or(Payload::None, Payload::Json);
        read(&self.bytes(method, path, payload, ANSWER_TIMEOUT).await?)
    }

    pub async fn get<T: DeserializeOwned>(&self, path: &str) -> Result<T, ApiError> {
        self.call(Method::GET, path, None).await
    }
}
