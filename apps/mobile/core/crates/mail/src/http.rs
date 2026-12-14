//! One mail server over HTTPS, and what it says when it refuses.

use bytes::Bytes;
use reqwest::Method;
use reqwest::header::CONTENT_TYPE;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::Value;
use std::collections::BTreeMap;
use std::time::Duration;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// For an answer that is data. A file takes as long as it takes.
pub const ANSWER_TIMEOUT: Duration = Duration::from_secs(30);
/// More than this is no answer of a mail server's.
const MAX_ANSWER: u64 = 32 * 1024 * 1024;

/// An RFC 9457 problem, as the mail server answers every error.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Problem {
    pub status: u16,
    /// The last part of its type, such as `two-factor-required`.
    pub slug: String,
    pub detail: String,
    /// The first complaint about each field of the request.
    pub errors: BTreeMap<String, String>,
    /// When a blocked sign-in may be tried again, in milliseconds since 1970.
    pub retry_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ApiError {
    /// Nobody answered: no network, or the server is down.
    Offline,
    /// Somebody answered, but not as a mail server does.
    NotUnderstood,
    Refused(Problem),
    /// The sign-in has ended, and only a password starts a new one.
    SignedOut,
}

impl ApiError {
    pub fn is(&self, slug: &str) -> bool {
        matches!(self, Self::Refused(problem) if problem.slug == slug)
    }

    /// The same may work in a moment.
    pub fn is_temporary(&self) -> bool {
        match self {
            Self::Offline | Self::NotUnderstood => true,
            // A full mailbox stays full.
            Self::Refused(p) => (p.status >= 500 && p.status != 507) || p.status == 429,
            Self::SignedOut => false,
        }
    }

    /// What to tell somebody when there is nothing better to say about it.
    pub fn text(&self) -> String {
        match self {
            Self::Offline => {
                "Couldn't reach your mail server. Check your connection and try again.".to_owned()
            }
            Self::NotUnderstood => {
                "Your mail server answered with something this app can't read.".to_owned()
            }
            Self::SignedOut => "You've been signed out. Sign in again.".to_owned(),
            Self::Refused(problem) => match problem.slug.as_str() {
                "internal" | "unavailable" | "" => {
                    "Something went wrong on your mail server. Try again in a moment.".to_owned()
                }
                "rate-limited" => "That was a lot at once. Wait a moment and try again.".to_owned(),
                _ => problem.detail.clone(),
            },
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProblemBody {
    #[serde(rename = "type", default)]
    kind: String,
    #[serde(default)]
    title: String,
    detail: Option<String>,
    #[serde(default)]
    errors: BTreeMap<String, Vec<String>>,
    retry_at: Option<i64>,
}

/// Reads a refusal. One without a problem in it, such as Cloudflare's own page, keeps its status.
fn read_problem(status: u16, body: &[u8]) -> Problem {
    let Ok(read) = serde_json::from_slice::<ProblemBody>(body) else {
        return Problem {
            status,
            ..Problem::default()
        };
    };
    Problem {
        status,
        slug: read.kind.rsplit('/').next().unwrap_or_default().to_owned(),
        detail: read.detail.unwrap_or(read.title),
        errors: read
            .errors
            .into_iter()
            .filter_map(|(field, all)| Some((field, all.into_iter().next()?)))
            .collect(),
        retry_at: read.retry_at,
    }
}

/// What a request carries.
#[derive(Clone)]
pub enum Payload {
    None,
    Json(Value),
    Bytes(Bytes),
}

#[derive(Clone)]
pub struct Http(reqwest::Client);

impl Http {
    pub fn new() -> Option<Self> {
        let client = reqwest::Client::builder()
            .connect_timeout(CONNECT_TIMEOUT)
            // A mail server never sends anybody on, and a token must not follow to somewhere else.
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .ok()?;
        Some(Self(client))
    }

    /// Sends one request to `url` and gives back the answer's bytes when it is a success.
    pub async fn send(
        &self,
        method: Method,
        url: &str,
        token: Option<&str>,
        payload: &Payload,
        timeout: Duration,
    ) -> Result<Vec<u8>, ApiError> {
        let mut request = self.0.request(method, url).timeout(timeout);
        if let Some(token) = token {
            request = request.bearer_auth(token);
        }
        request = match payload {
            Payload::None => request,
            Payload::Json(body) => request.json(body),
            Payload::Bytes(bytes) => request
                .header(CONTENT_TYPE, "application/octet-stream")
                .body(bytes.clone()),
        };
        let response = request.send().await.map_err(|_| ApiError::Offline)?;
        let status = response.status();
        if response.content_length().is_some_and(|l| l > MAX_ANSWER) {
            return Err(ApiError::NotUnderstood);
        }
        let body = response.bytes().await.map_err(|_| ApiError::Offline)?;
        if status.is_success() {
            Ok(body.to_vec())
        } else if status.is_redirection() {
            Err(ApiError::NotUnderstood)
        } else {
            Err(ApiError::Refused(read_problem(status.as_u16(), &body)))
        }
    }

    pub async fn json<T: DeserializeOwned>(
        &self,
        method: Method,
        url: &str,
        token: Option<&str>,
        payload: &Payload,
    ) -> Result<T, ApiError> {
        read(
            &self
                .send(method, url, token, payload, ANSWER_TIMEOUT)
                .await?,
        )
    }
}

/// An answer as what was asked for. One with nothing in it is read as `()`.
pub fn read<T: DeserializeOwned>(body: &[u8]) -> Result<T, ApiError> {
    let body = if body.is_empty() { b"null" } else { body };
    serde_json::from_slice(body).map_err(|_| ApiError::NotUnderstood)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_problem_is_read_by_its_type() {
        let body = br#"{"type":"https://runovahq.com/problems/validation-failed","title":"Bad","detail":"Too short.","errors":{"newPassword":["Too short.","Too plain."]}}"#;

        let problem = read_problem(400, body);

        assert_eq!(problem.slug, "validation-failed");
        assert_eq!(problem.errors["newPassword"], "Too short.");
        assert_eq!(ApiError::Refused(problem).text(), "Too short.");
    }

    #[test]
    fn a_page_in_place_of_a_problem_is_still_an_error_with_words() {
        let error = ApiError::Refused(read_problem(502, b"<html>Bad gateway</html>"));

        assert!(error.text().contains("Something went wrong"));
        assert!(!error.is("internal"));
    }

    #[test]
    fn nothing_is_an_answer_too() {
        assert_eq!(read::<()>(b""), Ok(()));
        assert_eq!(read::<u32>(b"<html>"), Err(ApiError::NotUnderstood));
    }
}
