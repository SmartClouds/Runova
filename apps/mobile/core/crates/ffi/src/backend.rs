//! What the app asks the website directly.

use async_trait::async_trait;
use runova_api::auth::{AuthError, Session};
use runova_crypto::handshake::os_random;
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::Arc;
use std::time::Duration;
use thiserror::Error;

#[derive(Debug, Error, Clone, PartialEq, Eq)]
pub enum BackendError {
    #[error("signed out")]
    SignedOut,
    #[error("{0}")]
    Failed(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PhoneRegistration {
    pub device_id: String,
    pub name: String,
    pub platform: String,
    pub identity_key: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SystemEntry {
    pub id: i64,
    pub remote_id: String,
    pub name: String,
    pub platform: String,
    pub kind: String,
    pub online: bool,
    pub own: bool,
    /// It takes its unattended-access password.
    pub unattended: bool,
    /// What it takes, such as `receive-files`. `None` from a website too old to say.
    pub features: Option<Vec<String>>,
}

#[async_trait]
pub trait Backend: Send + Sync {
    async fn register_phone(&self, phone: PhoneRegistration) -> Result<i64, BackendError>;
    async fn systems(&self) -> Result<Vec<SystemEntry>, BackendError>;

    /// Any read from the website's API, for screens that talk to it directly.
    async fn get_json(&self, _path: &str) -> Result<Value, BackendError> {
        Err(BackendError::Failed("Not available.".to_owned()))
    }

    /// Any change. `method` is an HTTP verb and an empty answer reads as null.
    async fn send_json(
        &self,
        _method: &str,
        _path: &str,
        _body: Value,
    ) -> Result<Value, BackendError> {
        Err(BackendError::Failed("Not available.".to_owned()))
    }

    /// The same change as another account on the phone, with that account's access token (E118).
    async fn send_json_as(
        &self,
        _token: &str,
        _method: &str,
        _path: &str,
        _body: Value,
    ) -> Result<Value, BackendError> {
        Err(BackendError::Failed("Not available.".to_owned()))
    }

    /// A request whose refusal matters (E144): what the website said, in its own words, and under
    /// which status. `if_match` is the version a change was made to.
    async fn ask(
        &self,
        method: &str,
        path: &str,
        body: Option<Value>,
        _if_match: Option<&str>,
    ) -> Result<Value, Refusal> {
        let answer = match (method, body) {
            ("GET", _) => self.get_json(path).await,
            (_, body) => {
                self.send_json(method, path, body.unwrap_or(Value::Null))
                    .await
            }
        };
        answer.map_err(|error| match error {
            BackendError::SignedOut => Refusal::SignedOut,
            BackendError::Failed(text) => Refusal::Problem { status: 0, text },
        })
    }

    /// Sends a file as the form field `file`.
    async fn upload(
        &self,
        _method: &str,
        _path: &str,
        _file: FileUpload,
    ) -> Result<Value, Refusal> {
        Err(Refusal::offline())
    }

    /// Reads a file. `name` is the one the website gives it, when it does.
    async fn download(&self, _path: &str) -> Result<FileDownload, Refusal> {
        Err(Refusal::offline())
    }

    /// A request whose answer is read as it came, whatever its status (E183): the end-to-end sync
    /// checks every answer itself. At most `max_bytes` + 1 bytes of the body are read, so a longer
    /// one is seen to be too long without being held whole. `Err` only when no answer came.
    async fn exchange(
        &self,
        _method: &str,
        _path: &str,
        _body: Option<String>,
        _max_bytes: usize,
    ) -> Result<RawReply, Refusal> {
        Err(Refusal::offline())
    }
}

/// An answer as it came: its status, its body, and the server's clock from its `Date` line.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RawReply {
    pub status: u16,
    pub body: String,
    pub date_ms: Option<i64>,
}

/// An HTTP date (`Tue, 22 Dec 2026 10:00:00 GMT`) in ms since 1970.
fn http_date_ms(text: &str) -> Option<i64> {
    let zoned = jiff::fmt::rfc2822::parse(text).ok()?;
    Some(zoned.timestamp().as_millisecond())
}

/// Why a request came to nothing.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refusal {
    SignedOut,
    /// `status` is 0 when no answer came.
    Problem {
        status: u16,
        text: String,
    },
}

impl Refusal {
    pub fn offline() -> Self {
        Self::Problem {
            status: 0,
            text: "Runova can't be reached. Check the connection and try again.".to_owned(),
        }
    }
}

#[derive(Debug, Clone)]
pub struct FileUpload {
    pub name: String,
    pub mime: String,
    pub bytes: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileDownload {
    pub name: Option<String>,
    pub bytes: Vec<u8>,
}

/// The line that says why something did not work: the field's own message when there is one.
fn problem_text(problem: &Value) -> String {
    let field = problem["errors"]
        .as_object()
        .and_then(|errors| errors.values().next())
        .and_then(|messages| messages.get(0));
    [field, problem.get("detail"), problem.get("title")]
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .find(|text| !text.is_empty())
        .unwrap_or("That did not work. Try again.")
        .to_owned()
}

/// A form with the one field `file`: its content type, and the body.
fn form_of(file: &FileUpload) -> (String, Vec<u8>) {
    let boundary: String = os_random(16)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    // As browsers do it: these three would end the name, or the line it is on.
    let name = file
        .name
        .replace('"', "%22")
        .replace('\r', "%0D")
        .replace('\n', "%0A");
    let plain = |c: char| c.is_ascii_graphic() && c != '"';
    let mime = if file.mime.contains('/') && file.mime.chars().all(plain) {
        file.mime.as_str()
    } else {
        "application/octet-stream"
    };
    let mut body = format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{name}\"\r\n\
         Content-Type: {mime}\r\n\r\n"
    )
    .into_bytes();
    body.extend_from_slice(&file.bytes);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    (format!("multipart/form-data; boundary={boundary}"), body)
}

/// The name in `Content-Disposition`, from the form that can hold any letter when it is there.
fn file_name(header: &str) -> Option<String> {
    let encoded = header
        .split(';')
        .find_map(|part| part.trim().strip_prefix("filename*=UTF-8''"))
        .map(percent_decoded);
    let plain = header
        .split(';')
        .find_map(|part| part.trim().strip_prefix("filename="))
        .map(|name| name.trim_matches('"').to_owned());
    encoded.or(plain).filter(|name| !name.is_empty())
}

fn percent_decoded(text: &str) -> String {
    let mut bytes = Vec::with_capacity(text.len());
    let mut rest = text.as_bytes();
    while let [first, after @ ..] = rest {
        let hex = after
            .get(..2)
            .filter(|_| *first == b'%')
            .and_then(|two| std::str::from_utf8(two).ok())
            .and_then(|two| u8::from_str_radix(two, 16).ok());
        bytes.push(hex.unwrap_or(*first));
        rest = if hex.is_some() { &after[2..] } else { after };
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EntryDto {
    id: i64,
    remote_id: String,
    name: String,
    platform: String,
    kind: String,
    online: bool,
    #[serde(default)]
    unattended_enabled: bool,
    #[serde(default)]
    features: Option<Vec<String>>,
}

#[derive(Deserialize)]
struct DirectoryDto {
    mine: Vec<EntryDto>,
    teammates: Vec<EntryDto>,
}

#[derive(Deserialize)]
struct RegisteredDto {
    id: i64,
}

/// Long enough for 25 MB on a slow connection.
const FILE_TIMEOUT: Duration = Duration::from_secs(600);

pub struct LiveBackend {
    site: String,
    session: Arc<Session>,
    client: reqwest::Client,
}

/// The type a change's body goes as: the website takes a PATCH only as a JSON merge patch.
pub fn content_type(method: &str) -> &'static str {
    if method == "PATCH" {
        "application/merge-patch+json"
    } else {
        "application/json"
    }
}

fn failed(error: impl ToString) -> BackendError {
    BackendError::Failed(error.to_string())
}

impl LiveBackend {
    pub fn new(site: String, session: Arc<Session>) -> Result<Self, String> {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(20))
            .build()
            .map_err(|e| e.to_string())?;
        Ok(Self {
            site: site.trim_end_matches('/').to_owned(),
            session,
            client,
        })
    }

    async fn token(&self) -> Result<String, BackendError> {
        self.session
            .access_token()
            .await
            .map_err(|error| match error {
                AuthError::SignedOut => BackendError::SignedOut,
                other => failed(other),
            })
    }

    /// Sends a request as the account in use, and reads a refusal as the website's problem.
    async fn ask_for(
        &self,
        request: reqwest::RequestBuilder,
    ) -> Result<reqwest::Response, Refusal> {
        let token = self.token().await.map_err(|error| match error {
            BackendError::SignedOut => Refusal::SignedOut,
            BackendError::Failed(_) => Refusal::offline(),
        })?;
        let response = request
            .bearer_auth(token)
            .send()
            .await
            .map_err(|_| Refusal::offline())?;
        match response.status().as_u16() {
            200..=299 => Ok(response),
            401 => Err(Refusal::SignedOut),
            status => {
                let problem = response.json::<Value>().await.unwrap_or(Value::Null);
                Err(Refusal::Problem {
                    status,
                    text: problem_text(&problem),
                })
            }
        }
    }

    async fn read(&self, response: reqwest::Response) -> Result<Value, BackendError> {
        match response.status().as_u16() {
            401 => Err(BackendError::SignedOut),
            204 => Ok(Value::Null),
            200..=299 => response.json().await.map_err(failed),
            status => Err(failed(format!("Runova answered {status}."))),
        }
    }
}

#[async_trait]
impl Backend for LiveBackend {
    async fn register_phone(&self, phone: PhoneRegistration) -> Result<i64, BackendError> {
        let response = self
            .client
            .post(format!("{}/api/v1/remote-devices", self.site))
            .bearer_auth(self.token().await?)
            .json(&json!({
                "deviceId": phone.device_id,
                "name": phone.name,
                "platform": phone.platform,
                "identityKey": phone.identity_key,
            }))
            .send()
            .await
            .map_err(failed)?;
        let dto: RegisteredDto =
            serde_json::from_value(self.read(response).await?).map_err(failed)?;
        Ok(dto.id)
    }

    async fn get_json(&self, path: &str) -> Result<Value, BackendError> {
        let response = self
            .client
            .get(format!("{}{path}", self.site))
            .bearer_auth(self.token().await?)
            .send()
            .await
            .map_err(failed)?;
        self.read(response).await
    }

    async fn send_json(
        &self,
        method: &str,
        path: &str,
        body: Value,
    ) -> Result<Value, BackendError> {
        let token = self.token().await?;
        self.send_json_as(&token, method, path, body).await
    }

    async fn send_json_as(
        &self,
        token: &str,
        method: &str,
        path: &str,
        body: Value,
    ) -> Result<Value, BackendError> {
        let verb = reqwest::Method::from_bytes(method.as_bytes()).map_err(failed)?;
        let response = self
            .client
            .request(verb, format!("{}{path}", self.site))
            .bearer_auth(token)
            // The server refuses a change with no version unless it is told any version will do.
            .header("if-match", "*")
            // Set before json(), which then keeps it. Set after, it is a second Content-Type
            // line, and the website answers 415 to both types at once.
            .header(reqwest::header::CONTENT_TYPE, content_type(method))
            .json(&body)
            .send()
            .await
            .map_err(failed)?;
        self.read(response).await
    }

    async fn ask(
        &self,
        method: &str,
        path: &str,
        body: Option<Value>,
        if_match: Option<&str>,
    ) -> Result<Value, Refusal> {
        let mut request = self.client.request(
            reqwest::Method::from_bytes(method.as_bytes()).map_err(|_| Refusal::offline())?,
            format!("{}{path}", self.site),
        );
        if let Some(version) = if_match {
            request = request.header("if-match", version);
        }
        if let Some(body) = body {
            request = request
                .header(reqwest::header::CONTENT_TYPE, content_type(method))
                .json(&body);
        }
        let response = self.ask_for(request).await?;
        if response.status().as_u16() == 204 {
            return Ok(Value::Null);
        }
        response.json().await.map_err(|_| Refusal::offline())
    }

    async fn upload(&self, method: &str, path: &str, file: FileUpload) -> Result<Value, Refusal> {
        let (kind, body) = form_of(&file);
        let request = self
            .client
            .request(
                reqwest::Method::from_bytes(method.as_bytes()).map_err(|_| Refusal::offline())?,
                format!("{}{path}", self.site),
            )
            .timeout(FILE_TIMEOUT)
            .header(reqwest::header::CONTENT_TYPE, kind)
            .body(body);
        let response = self.ask_for(request).await?;
        response.json().await.map_err(|_| Refusal::offline())
    }

    async fn exchange(
        &self,
        method: &str,
        path: &str,
        body: Option<String>,
        max_bytes: usize,
    ) -> Result<RawReply, Refusal> {
        let token = self.token().await.map_err(|error| match error {
            BackendError::SignedOut => Refusal::SignedOut,
            BackendError::Failed(_) => Refusal::offline(),
        })?;
        let method =
            reqwest::Method::from_bytes(method.as_bytes()).map_err(|_| Refusal::offline())?;
        let mut request = self
            .client
            .request(method, format!("{}{path}", self.site))
            .bearer_auth(token);
        if let Some(body) = body {
            request = request
                .header(reqwest::header::CONTENT_TYPE, "application/json")
                .body(body);
        }
        let mut response = request.send().await.map_err(|_| Refusal::offline())?;
        let status = response.status().as_u16();
        let date_ms = response
            .headers()
            .get(reqwest::header::DATE)
            .and_then(|v| v.to_str().ok())
            .and_then(http_date_ms);
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| Refusal::offline())? {
            let room = max_bytes + 1 - bytes.len();
            bytes.extend_from_slice(&chunk[..chunk.len().min(room)]);
            if bytes.len() > max_bytes {
                break;
            }
        }
        Ok(RawReply {
            status,
            body: String::from_utf8_lossy(&bytes).into_owned(),
            date_ms,
        })
    }

    async fn download(&self, path: &str) -> Result<FileDownload, Refusal> {
        let request = self
            .client
            .get(format!("{}{path}", self.site))
            .timeout(FILE_TIMEOUT);
        let response = self.ask_for(request).await?;
        let name = response
            .headers()
            .get(reqwest::header::CONTENT_DISPOSITION)
            .and_then(|header| header.to_str().ok())
            .and_then(file_name);
        let bytes = response
            .bytes()
            .await
            .map_err(|_| Refusal::offline())?
            .to_vec();
        Ok(FileDownload { name, bytes })
    }

    async fn systems(&self) -> Result<Vec<SystemEntry>, BackendError> {
        let response = self
            .client
            .get(format!("{}/api/v1/reachable-devices", self.site))
            .bearer_auth(self.token().await?)
            .send()
            .await
            .map_err(failed)?;
        let dto: DirectoryDto =
            serde_json::from_value(self.read(response).await?).map_err(failed)?;
        let entry = |own: bool| {
            move |e: EntryDto| SystemEntry {
                id: e.id,
                remote_id: e.remote_id,
                name: e.name,
                platform: e.platform,
                kind: e.kind,
                online: e.online,
                own,
                unattended: e.unattended_enabled,
                features: e.features,
            }
        };
        let mut systems: Vec<_> = dto.mine.into_iter().map(entry(true)).collect();
        systems.extend(dto.teammates.into_iter().map(entry(false)));
        Ok(systems)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_problem_reads_as_its_most_exact_line() {
        let text = |problem| problem_text(&problem);
        assert_eq!(
            text(json!({"title": "Bad", "detail": "", "errors": {"name": ["Too long."]}})),
            "Too long."
        );
        assert_eq!(
            text(json!({"title": "Bad", "detail": "Closed."})),
            "Closed."
        );
        assert_eq!(text(json!({"title": "Bad"})), "Bad");
        assert_eq!(text(Value::Null), "That did not work. Try again.");
    }

    #[test]
    fn a_form_holds_the_file_and_no_name_can_break_out_of_it() {
        let (kind, body) = form_of(&FileUpload {
            name: "a\"\r\nX-Evil: 1.png".to_owned(),
            mime: "image/png\r\nX-Evil: 1".to_owned(),
            bytes: vec![1, 2, 255],
        });
        let boundary = kind.strip_prefix("multipart/form-data; boundary=").unwrap();
        assert_eq!(boundary.len(), 32);
        let text = String::from_utf8_lossy(&body);
        assert!(text.starts_with(&format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; \
             filename=\"a%22%0D%0AX-Evil: 1.png\"\r\nContent-Type: application/octet-stream\r\n\r\n"
        )));
        assert!(body.windows(3).any(|three| three == [1, 2, 255]));
        assert!(text.ends_with(&format!("\r\n--{boundary}--\r\n")));
    }

    #[test]
    fn a_file_keeps_the_name_it_was_given() {
        let name = |header| file_name(header);
        assert_eq!(
            name("attachment; filename=\"a.png\"; filename*=UTF-8''caf%C3%A9%20%231.png"),
            Some("caf\u{e9} #1.png".to_owned())
        );
        assert_eq!(
            name("attachment; filename=notes.txt"),
            Some("notes.txt".to_owned())
        );
        assert_eq!(name("attachment"), None);
        assert_eq!(percent_decoded("50%, 1%2"), "50%, 1%2");
    }
}
