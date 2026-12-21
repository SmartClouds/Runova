//! What the demo computer answers, from one JSON file per feature. Each method maps to
//! `{"result": value}`, `{"error": {"code", "message"}}`, or for a stream
//! `{"events": [...], "bytes": ["text", ...], "end": true}`. A stream with `"end": false` stays
//! open, as a terminal does. An answer that depends on what was asked for names the parameter in
//! `"by"` and keeps, in `"cases"`, the fields that differ for each value, laid over `"result"`. A
//! list answer has no fields, so its case holds the whole list for that value under `"result"`.
//! A case key is the parameter's text, `"true"` or `"false"` for a flag, `"none"` when it was not
//! sent, and `"given"` for a list or an object.

use serde::Deserialize;
use serde_json::{Map, Value};
use std::collections::HashMap;
use std::sync::OnceLock;

/// The answer files, each a JSON object keyed by method.
const FILES: &[(&str, &str)] = &[
    ("core", include_str!("answers/core.json")),
    ("terminals", include_str!("answers/terminals.json")),
    ("git", include_str!("answers/git.json")),
    ("status", include_str!("answers/status.json")),
    ("dashboard", include_str!("answers/dashboard.json")),
    ("vault", include_str!("answers/vault.json")),
    ("agents", include_str!("answers/agents.json")),
    ("studio", include_str!("answers/studio.json")),
    ("cloudflare", include_str!("answers/cloudflare.json")),
    ("deploy", include_str!("answers/deploy.json")),
    ("ops", include_str!("answers/ops.json")),
    ("tasks", include_str!("answers/tasks.json")),
    // Written by the desktop's own code, in teamDemo.test.ts.
    ("teams", include_str!("answers/teams.json")),
];

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct Refusal {
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Answer {
    #[serde(default)]
    pub result: Option<Value>,
    #[serde(default)]
    pub error: Option<Refusal>,
    #[serde(default)]
    pub events: Vec<Value>,
    /// Stream bytes, as text.
    #[serde(default)]
    pub bytes: Vec<String>,
    #[serde(default = "ends")]
    pub end: bool,
    /// The parameter `cases` is keyed by.
    #[serde(default)]
    pub by: Option<String>,
    #[serde(default)]
    pub cases: HashMap<String, Map<String, Value>>,
}

impl Answer {
    /// The result for these parameters: `result`, with the fields of the matching case laid over it.
    pub(crate) fn result_for(&self, params: Option<&Value>) -> Value {
        let mut result = self.result.clone().unwrap_or(Value::Null);
        let case = self
            .by
            .as_deref()
            .map(|by| case_key(params.and_then(|p| p.get(by))))
            .and_then(|key| self.cases.get(key.as_str()));
        // A list answer can not take fields, so its case gives the whole list under "result".
        if let Some(whole) = case
            .filter(|_| !result.is_object())
            .and_then(|c| c.get("result"))
        {
            return whole.clone();
        }
        if let (Some(case), Value::Object(fields)) = (case, &mut result) {
            for (key, value) in case {
                fields.insert(key.clone(), value.clone());
            }
        }
        result
    }
}

/// When the demo's team was looked at, as its file has it. The same as `NOW` in the desktop's
/// `teamDemo.test.ts`.
pub(crate) const DEMO_NOW: i64 = 1_780_000_000_000;
/// Further from it than this is a number of something else.
const DEMO_SPAN: i64 = 60 * 86_400_000;

/// Moves the moments in an answer so that the demo's team started an hour before `now`.
fn fresh(value: Value, now: i64) -> Value {
    match value {
        Value::Number(number) => match number.as_i64() {
            Some(at) if (at - DEMO_NOW).abs() <= DEMO_SPAN => Value::from(at - DEMO_NOW + now),
            _ => Value::Number(number),
        },
        Value::Array(items) => items.into_iter().map(|one| fresh(one, now)).collect(),
        Value::Object(fields) => fields
            .into_iter()
            .map(|(key, one)| (key, fresh(one, now)))
            .collect(),
        other => other,
    }
}

/// The result for these parameters, as of now.
pub(crate) fn result_now(method: &str, answer: &Answer, params: Option<&Value>) -> Value {
    let result = answer.result_for(params);
    if method.starts_with("teams.") {
        fresh(result, jiff::Timestamp::now().as_millisecond())
    } else {
        result
    }
}

/// The case a parameter picks: its text, a flag's value, `none` when absent, `given` otherwise.
fn case_key(value: Option<&Value>) -> String {
    match value {
        None | Some(Value::Null) => "none".to_owned(),
        Some(Value::String(text)) => text.clone(),
        Some(Value::Bool(flag)) => flag.to_string(),
        Some(Value::Number(number)) => number.to_string(),
        Some(_) => "given".to_owned(),
    }
}

fn ends() -> bool {
    true
}

fn read() -> HashMap<String, Answer> {
    let mut all = HashMap::new();
    for (name, text) in FILES {
        let file: HashMap<String, Answer> = serde_json::from_str(text)
            .unwrap_or_else(|error| panic!("demo answers {name}.json: {error}"));
        for (method, answer) in file {
            assert!(
                all.insert(method.clone(), answer).is_none(),
                "{method} is answered twice"
            );
        }
    }
    all
}

pub(crate) fn answers() -> &'static HashMap<String, Answer> {
    static ANSWERS: OnceLock<HashMap<String, Answer>> = OnceLock::new();
    ANSWERS.get_or_init(read)
}

/// Every method the demo computer answers.
pub fn answered_methods() -> Vec<String> {
    let mut methods: Vec<String> = answers().keys().cloned().collect();
    methods.sort();
    methods
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn the_times_of_a_team_move_to_the_day_it_is_looked_at() {
        let now = DEMO_NOW + 5_000_000_000;
        let moved = fresh(
            json!({"createdAt": DEMO_NOW - 60_000, "endedAt": null, "total": 5,
                   "rows": [{"at": 10_000, "time": DEMO_NOW}], "key": "1780000000000"}),
            now,
        );
        assert_eq!(
            moved,
            json!({"createdAt": now - 60_000, "endedAt": null, "total": 5,
                   "rows": [{"at": 10_000, "time": now}], "key": "1780000000000"})
        );
    }
}
