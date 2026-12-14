//! The website as its own OpenAPI snapshot describes it. The website's tests keep that file in step
//! with its code, so a fake backend that answers from here answers the way the real one does.
//!
//! Each call is checked against the route the website has: the route and method exist, the body
//! goes as a type the route takes, every field in it is one the website knows and of the right
//! type, and the query asks only for what the route reads. The answer is built from the route's
//! success response, so the phone reads the website's real field names and types instead of a
//! hand-written fixture that can drift from them, as the cloud monitor ids once did.

use serde_json::{Map, Value, json};
use std::collections::BTreeSet;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};

const SNAPSHOT: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../../../website/api/tests/Runova.Website.IntegrationTests/Snapshots/openapi-v1.verified.json"
);

/// How answers are filled in.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Fill {
    /// Every field there and holding a value.
    Every,
    /// Every field the website may leave out left out, and every one it may send as null null.
    Least,
}

type Tweak = Box<dyn Fn(&mut Value) + Send + Sync>;
type Handler = Box<dyn Fn(&Call) -> Option<(u16, Value)> + Send + Sync>;

/// One call as a handler sees it, after it was checked.
pub struct Call {
    pub method: String,
    pub template: String,
    /// The path and the query as they came.
    pub target: String,
    pub body: Option<Value>,
    /// The body's bytes, for a route that takes a file.
    pub bytes: Vec<u8>,
    pub authorization: Option<String>,
}

pub struct Website {
    doc: Value,
    fill: Fill,
    called: Mutex<BTreeSet<(String, String)>>,
    problems: Mutex<Vec<String>>,
    tweaks: Mutex<Vec<(String, String, Tweak)>>,
    handlers: Mutex<Vec<Handler>>,
}

fn types(schema: &Value) -> Vec<&str> {
    match schema.get("type") {
        Some(Value::String(one)) => vec![one.as_str()],
        Some(Value::Array(many)) => many.iter().filter_map(Value::as_str).collect(),
        _ if schema.get("properties").is_some() => vec!["object"],
        _ => Vec::new(),
    }
}

fn kind_of(value: &Value) -> &'static str {
    match value {
        Value::Null => "null",
        Value::Bool(_) => "boolean",
        Value::Number(n) if n.is_i64() || n.is_u64() => "integer",
        Value::Number(_) => "number",
        Value::String(_) => "string",
        Value::Array(_) => "array",
        Value::Object(_) => "object",
    }
}

fn is_uuid(text: &str) -> bool {
    text.len() == 36
        && text.char_indices().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => c == '-',
            _ => c.is_ascii_hexdigit(),
        })
}

/// A route template's segments with every `{name}` as `{}`, so templates compare by shape.
pub fn shape(template: &str) -> String {
    template
        .trim_end_matches('/')
        .split('/')
        .map(|segment| {
            if segment.starts_with('{') {
                "{}"
            } else {
                segment
            }
        })
        .collect::<Vec<_>>()
        .join("/")
}

impl Website {
    pub fn load(fill: Fill) -> Arc<Self> {
        Self::load_from(SNAPSHOT, fill)
    }

    /// Another server with a snapshot of its own, such as the mail server (E163).
    pub fn load_from(snapshot: &str, fill: Fill) -> Arc<Self> {
        let text = std::fs::read_to_string(snapshot)
            .unwrap_or_else(|e| panic!("the OpenAPI snapshot at {snapshot}: {e}"));
        Arc::new(Self {
            doc: serde_json::from_str(&text).expect("the snapshot is JSON"),
            fill,
            called: Mutex::default(),
            problems: Mutex::default(),
            tweaks: Mutex::default(),
            handlers: Mutex::default(),
        })
    }

    /// Every route the phone called, as (method, template).
    pub fn called(&self) -> BTreeSet<(String, String)> {
        self.called.lock().unwrap().clone()
    }

    /// Every way a call did not match the website.
    pub fn problems(&self) -> Vec<String> {
        self.problems.lock().unwrap().clone()
    }

    pub fn was_called(&self, method: &str, template: &str) -> bool {
        self.called
            .lock()
            .unwrap()
            .contains(&(method.to_owned(), template.to_owned()))
    }

    /// Changes a value in the answers of one route, for a test that needs, say, an Owner's team.
    /// The shape stays the website's: the tweak is checked against the schema like the rest.
    pub fn tweak(
        &self,
        method: &str,
        template: &str,
        change: impl Fn(&mut Value) + Send + Sync + 'static,
    ) {
        self.tweaks.lock().unwrap().push((
            method.to_owned(),
            template.to_owned(),
            Box::new(change),
        ));
    }

    /// Answers calls itself, for a server that remembers. The newest one with an answer wins, and a
    /// success it gives is checked against the route's schema like the rest.
    pub fn handle(&self, handler: impl Fn(&Call) -> Option<(u16, Value)> + Send + Sync + 'static) {
        self.handlers.lock().unwrap().push(Box::new(handler));
    }

    /// What the website sends for one of its schemas, such as a notification on the hub.
    pub fn sample_of(&self, schema: &str) -> Value {
        self.sample(
            &json!({ "$ref": format!("#/components/schemas/{schema}") }),
            0,
        )
    }

    fn resolve<'a>(&'a self, schema: &'a Value) -> &'a Value {
        match schema.get("$ref").and_then(Value::as_str) {
            Some(reference) => {
                let name = reference.trim_start_matches("#/components/schemas/");
                let found = &self.doc["components"]["schemas"][name];
                assert!(!found.is_null(), "the snapshot has no schema {name}");
                self.resolve(found)
            }
            None => schema,
        }
    }

    fn sample(&self, schema: &Value, depth: usize) -> Value {
        let schema = self.resolve(schema);
        let least = self.fill == Fill::Least;
        if depth > 12 {
            return Value::Null;
        }
        if let Some(options) = schema.get("enum").and_then(Value::as_array) {
            if least && options.contains(&Value::Null) {
                return Value::Null;
            }
            return options
                .iter()
                .find(|o| !o.is_null())
                .cloned()
                .unwrap_or(Value::Null);
        }
        if let Some(choices) = schema
            .get("oneOf")
            .or_else(|| schema.get("anyOf"))
            .and_then(Value::as_array)
        {
            let is_null = |c: &Value| types(self.resolve(c)) == ["null"];
            if least && choices.iter().any(is_null) {
                return Value::Null;
            }
            return choices
                .iter()
                .find(|c| !is_null(c))
                .map(|c| self.sample(c, depth + 1))
                .unwrap_or(Value::Null);
        }
        let kinds = types(schema);
        if least && kinds.contains(&"null") {
            return Value::Null;
        }
        // A number the website writes as a number, though it reads one from a string too.
        for kind in ["integer", "number", "boolean", "array", "object", "string"] {
            if !kinds.contains(&kind) {
                continue;
            }
            return match kind {
                "integer" => json!(1),
                "number" => json!(0.5),
                "boolean" => json!(true),
                "array" => json!([self.sample(&schema["items"], depth + 1)]),
                "object" => {
                    let required: Vec<&str> = schema
                        .get("required")
                        .and_then(Value::as_array)
                        .map(|r| r.iter().filter_map(Value::as_str).collect())
                        .unwrap_or_default();
                    let mut object = Map::new();
                    if let Some(properties) = schema.get("properties").and_then(Value::as_object) {
                        for (name, property) in properties {
                            if least && !required.contains(&name.as_str()) {
                                continue;
                            }
                            object.insert(name.clone(), self.sample(property, depth + 1));
                        }
                    }
                    Value::Object(object)
                }
                _ => json!(match schema.get("format").and_then(Value::as_str) {
                    Some("date-time") => "2026-12-08T07:00:00Z",
                    Some("uuid") => "3f2b8c1e-0d4a-4b7e-9a51-6c2d8e7f1a00",
                    _ => "text",
                }),
            };
        }
        // No type at all takes anything, like a JSON element.
        json!({})
    }

    /// Whether `value` is something the website takes for `schema`, as it would bind it.
    fn check(&self, schema: &Value, value: &Value, at: &str, problems: &mut Vec<String>) {
        let schema = self.resolve(schema);
        if let Some(options) = schema.get("enum").and_then(Value::as_array) {
            if !options.contains(value) {
                problems.push(format!(
                    "{at}: the website takes one of {options:?}, not {value}"
                ));
            }
            return;
        }
        if let Some(choices) = schema
            .get("oneOf")
            .or_else(|| schema.get("anyOf"))
            .and_then(Value::as_array)
        {
            let fits = choices.iter().any(|c| {
                let mut none = Vec::new();
                self.check(c, value, at, &mut none);
                none.is_empty()
            });
            if !fits {
                problems.push(format!("{at}: {value} fits none of the website's choices"));
            }
            return;
        }
        let kinds = types(schema);
        if kinds.is_empty() {
            return;
        }
        let kind = kind_of(value);
        let fits = kinds.contains(&kind) || (kind == "integer" && kinds.contains(&"number"));
        if !fits {
            problems.push(format!(
                "{at}: the website takes {kinds:?}, the phone sent {value}"
            ));
            return;
        }
        match value {
            Value::String(text) => {
                let length = text.chars().count() as u64;
                if let Some(min) = schema.get("minLength").and_then(Value::as_u64)
                    && length < min
                {
                    problems.push(format!(
                        "{at}: at least {min} characters, the phone sent {length}"
                    ));
                }
                if let Some(max) = schema.get("maxLength").and_then(Value::as_u64)
                    && length > max
                {
                    problems.push(format!(
                        "{at}: at most {max} characters, the phone sent {length}"
                    ));
                }
                if schema.get("format").and_then(Value::as_str) == Some("uuid") && !is_uuid(text) {
                    problems.push(format!("{at}: the website takes a UUID, not {text:?}"));
                }
            }
            Value::Array(items) => {
                for (i, item) in items.iter().enumerate() {
                    self.check(&schema["items"], item, &format!("{at}[{i}]"), problems);
                }
            }
            Value::Object(fields) => {
                let properties = schema.get("properties").and_then(Value::as_object);
                let closed = schema.get("additionalProperties") == Some(&Value::Bool(false));
                for (name, field) in fields {
                    match properties.and_then(|p| p.get(name)) {
                        Some(property) => {
                            self.check(property, field, &format!("{at}.{name}"), problems)
                        }
                        // The website refuses a field it does not know.
                        None if closed => {
                            problems.push(format!("{at}.{name}: the website has no such field"))
                        }
                        None => {}
                    }
                }
            }
            _ => {}
        }
    }

    /// The route that `path` reaches with `method`, preferring the template with the most fixed
    /// segments, so `/sessions/current` is not taken for `/sessions/{id}`.
    fn route(&self, method: &str, path: &str) -> Result<(String, &Value), String> {
        let want: Vec<&str> = path.trim_end_matches('/').split('/').collect();
        let verb = method.to_ascii_lowercase();
        let mut best: Option<(usize, &String, &Value)> = None;
        let mut other_methods = Vec::new();
        let paths = self.doc["paths"]
            .as_object()
            .expect("the snapshot has paths");
        for (template, operations) in paths {
            let have: Vec<&str> = template.trim_end_matches('/').split('/').collect();
            if have.len() != want.len() {
                continue;
            }
            let operation = operations.get(&verb);
            let mut fixed = 0;
            let fits = have.iter().zip(&want).all(|(h, w)| {
                if let Some(name) = h.strip_prefix('{').and_then(|h| h.strip_suffix('}')) {
                    let schema = operation
                        .or_else(|| operations.as_object().and_then(|o| o.values().next()))
                        .and_then(|o| o.get("parameters"))
                        .and_then(Value::as_array)
                        .and_then(|ps| ps.iter().find(|p| p["name"] == name && p["in"] == "path"))
                        .map(|p| &p["schema"]);
                    let numeric = schema.is_some_and(|s| types(s) == ["integer"]);
                    !numeric || w.parse::<i64>().is_ok()
                } else {
                    fixed += usize::from(h == w);
                    h == w
                }
            });
            if !fits {
                continue;
            }
            match operation {
                Some(operation) if best.is_none_or(|(most, _, _)| fixed > most) => {
                    best = Some((fixed, template, operation))
                }
                Some(_) => {}
                None => other_methods.push(template.clone()),
            }
        }
        match best {
            Some((_, template, operation)) => Ok((template.clone(), operation)),
            None if !other_methods.is_empty() => Err(format!(
                "{method} {path}: the website has no {method} on {}",
                other_methods.join(", ")
            )),
            None => Err(format!("{method} {path}: the website has no such route")),
        }
    }

    /// One call from the phone: checked against the website, and answered with the status and
    /// body the website's route gives on success. `content_types` is every Content-Type line the
    /// request carried. A mismatch is kept for [`Website::problems`] and answered as an error.
    pub fn call(
        &self,
        method: &str,
        path_and_query: &str,
        body: Option<&Value>,
        content_types: &[String],
    ) -> Result<(u16, Value), String> {
        self.call_as(
            method,
            path_and_query,
            body,
            content_types,
            Vec::new(),
            None,
        )
    }

    fn call_as(
        &self,
        method: &str,
        path_and_query: &str,
        body: Option<&Value>,
        content_types: &[String],
        bytes: Vec<u8>,
        authorization: Option<String>,
    ) -> Result<(u16, Value), String> {
        let outcome = self.answer(
            method,
            path_and_query,
            body,
            content_types,
            bytes,
            authorization,
        );
        if let Err(problem) = &outcome {
            self.problems.lock().unwrap().push(problem.clone());
        }
        outcome
    }

    fn answer(
        &self,
        method: &str,
        path_and_query: &str,
        body: Option<&Value>,
        content_types: &[String],
        bytes: Vec<u8>,
        authorization: Option<String>,
    ) -> Result<(u16, Value), String> {
        let (path, query) = path_and_query
            .split_once('?')
            .unwrap_or((path_and_query, ""));
        let (template, operation) = self.route(method, path)?;
        self.called
            .lock()
            .unwrap()
            .insert((method.to_owned(), template.clone()));
        let call = format!("{method} {template}");

        let parameters = operation["parameters"]
            .as_array()
            .cloned()
            .unwrap_or_default();
        for pair in query.split('&').filter(|p| !p.is_empty()) {
            let name = pair.split_once('=').map_or(pair, |(n, _)| n);
            if !parameters
                .iter()
                .any(|p| p["name"] == name && p["in"] == "query")
            {
                return Err(format!(
                    "{call}: the website reads no query parameter {name}"
                ));
            }
        }

        match operation["requestBody"]["content"].as_object() {
            Some(takes) => {
                let [sent] = content_types else {
                    return Err(format!(
                        "{call}: the request has {} Content-Type lines {content_types:?}, the website wants one",
                        content_types.len()
                    ));
                };
                // A route that takes a file takes any type, and its schema says nothing of the bytes.
                let is_file = takes.contains_key("*/*");
                let Some(media) = takes.get(sent.as_str()).or_else(|| takes.get("*/*")) else {
                    return Err(format!(
                        "{call}: the website takes {:?}, not {sent}",
                        takes.keys().collect::<Vec<_>>()
                    ));
                };
                let mut problems = Vec::new();
                if !is_file {
                    self.check(
                        &media["schema"],
                        body.unwrap_or(&Value::Null),
                        "body",
                        &mut problems,
                    );
                }
                if !problems.is_empty() {
                    return Err(format!("{call}: {}", problems.join("; ")));
                }
            }
            // A route without a body ignores one, as long as it says nothing.
            None => {
                if let Some(body) = body.filter(|b| !b.is_null() && **b != json!({})) {
                    return Err(format!(
                        "{call}: the website takes no body, the phone sent {body}"
                    ));
                }
            }
        }

        let asked = Call {
            method: method.to_owned(),
            template: template.clone(),
            target: path_and_query.to_owned(),
            body: body.cloned(),
            bytes,
            authorization,
        };
        let handled = self
            .handlers
            .lock()
            .unwrap()
            .iter()
            .rev()
            .find_map(|handler| handler(&asked));
        if let Some((status, answer)) = handled.as_ref().filter(|(s, _)| *s >= 300) {
            return Ok((*status, answer.clone()));
        }

        let responses = operation["responses"]
            .as_object()
            .cloned()
            .unwrap_or_default();
        let (status, response) = responses
            .iter()
            .filter_map(|(code, r)| Some((code.parse::<u16>().ok()?, r)))
            .filter(|(code, _)| (200..300).contains(code))
            .min_by_key(|(code, _)| *code)
            .ok_or_else(|| format!("{call}: the website gives no success answer"))?;
        let mut answer = match response["content"]["application/json"].get("schema") {
            _ if handled.is_some() => handled.map(|(_, answer)| answer).unwrap_or_default(),
            Some(schema) => self.sample(schema, 0),
            None => Value::Null,
        };
        for (m, t, change) in self.tweaks.lock().unwrap().iter() {
            if m == method && *t == template {
                change(&mut answer);
            }
        }
        if let Some(schema) = response["content"]["application/json"].get("schema") {
            let mut problems = Vec::new();
            self.check(schema, &answer, "tweaked answer", &mut problems);
            assert!(problems.is_empty(), "{call}: {problems:?}");
        }
        Ok((status, answer))
    }
}

/// A real HTTP server on this machine that answers as `website`, for `LiveBackend` and the sign-in
/// calls to go through their own HTTP code. A call that does not match answers 500.
pub fn serve(website: Arc<Website>) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let site = format!("http://{}", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { return };
            let website = website.clone();
            std::thread::spawn(move || {
                let mut bytes = Vec::new();
                let mut chunk = [0u8; 4096];
                let head_end = loop {
                    let read = stream.read(&mut chunk).unwrap_or(0);
                    if read == 0 {
                        return;
                    }
                    bytes.extend_from_slice(&chunk[..read]);
                    if let Some(at) = bytes.windows(4).position(|w| w == b"\r\n\r\n") {
                        break at;
                    }
                };
                let head = String::from_utf8_lossy(&bytes[..head_end]).into_owned();
                let mut lines = head.split("\r\n");
                let mut start = lines.next().unwrap_or_default().split(' ');
                let method = start.next().unwrap_or_default().to_owned();
                let target = start.next().unwrap_or_default().to_owned();
                let headers: Vec<(String, String)> = lines
                    .filter_map(|l| l.split_once(':'))
                    .map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_owned()))
                    .collect();
                let length = headers
                    .iter()
                    .find(|(k, _)| k == "content-length")
                    .and_then(|(_, v)| v.parse::<usize>().ok())
                    .unwrap_or(0);
                while bytes.len() < head_end + 4 + length {
                    let read = stream.read(&mut chunk).unwrap_or(0);
                    if read == 0 {
                        break;
                    }
                    bytes.extend_from_slice(&chunk[..read]);
                }
                let body: Option<Value> = (length > 0)
                    .then(|| serde_json::from_slice(&bytes[head_end + 4..]).ok())
                    .flatten();
                let types: Vec<String> = headers
                    .iter()
                    .filter(|(k, _)| k == "content-type")
                    .map(|(_, v)| v.clone())
                    .collect();
                let authorization = headers
                    .iter()
                    .find(|(k, _)| k == "authorization")
                    .map(|(_, v)| v.clone());
                let sent = bytes[head_end + 4..].to_vec();
                let answered =
                    website.call_as(&method, &target, body.as_ref(), &types, sent, authorization);
                let (status, text) = match answered {
                    Ok((status, Value::Null)) if status == 204 => (status, String::new()),
                    Ok((status, answer)) => (status, answer.to_string()),
                    Err(problem) => (500, json!({ "problem": problem }).to_string()),
                };
                let reply = format!(
                    "HTTP/1.1 {status} X\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{text}",
                    text.len()
                );
                let _ = stream.write_all(reply.as_bytes());
                let _ = stream.flush();
            });
        }
    });
    site
}
