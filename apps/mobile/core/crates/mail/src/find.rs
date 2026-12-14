//! Finding somebody's mail server from their email address, or from the address they typed.

use crate::http::{ApiError, Http, Payload};
use reqwest::{Method, Url};
use serde::Deserialize;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Found {
    Server,
    /// Something answers there, and it is no mail server.
    Nothing,
    /// A mail server that nobody finished setting up.
    NotSetUp,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Health {
    #[serde(rename = "version")]
    _version: String,
    setup_required: bool,
}

/// The part of an email address after the @, when it looks like one.
pub fn domain_of(email: &str) -> Option<&str> {
    let (name, domain) = email.rsplit_once('@')?;
    let is_domain = domain.contains('.')
        && domain
            .split('.')
            .all(|part| !part.is_empty() && part.chars().all(|c| c.is_alphanumeric() || c == '-'));
    (!name.is_empty() && !name.contains(char::is_whitespace) && is_domain).then_some(domain)
}

/// Where the server of a domain is when nobody put it somewhere else.
pub fn usual_address(domain: &str) -> Option<String> {
    server_address(&format!("mail.{domain}"))
}

/// `https://` and the host of what somebody typed: a bare name, or a whole address from a browser.
/// Mail and passwords go over nothing but HTTPS, so `http://` becomes that as well.
pub fn server_address(typed: &str) -> Option<String> {
    let typed = typed.trim();
    let rest = typed.split_once("://").map_or(typed, |(_, rest)| rest);
    let url = Url::parse(&format!("https://{rest}")).ok()?;
    let host = url.host_str()?;
    if !host.contains('.') || !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    Some(match url.port() {
        Some(port) => format!("https://{host}:{port}"),
        None => format!("https://{host}"),
    })
}

/// The address as people say it.
pub fn name_of(address: &str) -> &str {
    address.strip_prefix("https://").unwrap_or(address)
}

pub async fn look(http: &Http, base: &str) -> Result<Found, ApiError> {
    let url = format!("{base}/api/v1/health");
    match http
        .json::<Health>(Method::GET, &url, None, &Payload::None)
        .await
    {
        Ok(health) if health.setup_required => Ok(Found::NotSetUp),
        Ok(_) => Ok(Found::Server),
        Err(ApiError::Offline) => Err(ApiError::Offline),
        Err(_) => Ok(Found::Nothing),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_domain_is_only_taken_from_an_address() {
        assert_eq!(domain_of("sam@example.com"), Some("example.com"));
        assert_eq!(domain_of("sam@bücher.example"), Some("bücher.example"));
        for wrong in [
            "sam",
            "sam@",
            "@example.com",
            "sam@example",
            "sam@a..b",
            "s am@example.com",
            "sam@example.com/x",
        ] {
            assert_eq!(domain_of(wrong), None, "{wrong}");
        }
    }

    #[test]
    fn what_somebody_typed_becomes_an_https_address() {
        for (typed, address) in [
            (" mail.example.com ", "https://mail.example.com"),
            (
                "https://mail.example.com/mail/inbox?x=1",
                "https://mail.example.com",
            ),
            ("http://mail.example.com", "https://mail.example.com"),
            ("mail.example.com:8443", "https://mail.example.com:8443"),
            ("MAIL.Example.com", "https://mail.example.com"),
        ] {
            assert_eq!(server_address(typed).as_deref(), Some(address), "{typed}");
        }
        for wrong in [
            "",
            "mail",
            "https://",
            "sam@mail.example.com",
            "a b.example.com",
        ] {
            assert_eq!(server_address(wrong), None, "{wrong}");
        }
    }
}
