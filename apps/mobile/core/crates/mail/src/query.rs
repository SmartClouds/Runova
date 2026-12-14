//! What somebody typed into the search box, read by the same rules as on the mail server
//! (`SearchQuery.cs`): words, "phrases" and `operator:value` pairs.
//!
//! Nothing of it is passed on as syntax. Every word becomes a quoted string for FTS5 with the quotes
//! in it doubled, so its own operators are only ever words to look for.

/// Longer ones are cut. Nobody types this much.
const MAX_LENGTH: usize = 500;
const MAX_WORDS: usize = 30;
const DAY_MS: i64 = 86_400_000;
const OPERATORS: [&str; 9] = [
    "from", "to", "subject", "in", "label", "has", "is", "after", "before",
];

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Query {
    /// The FTS5 expression, or none when there are no words to look for.
    pub matching: Option<String>,
    /// A folder by kind or name.
    pub folder: Option<String>,
    pub label: Option<String>,
    pub read: Option<bool>,
    pub starred: bool,
    pub has_files: bool,
    /// From the start of this day, in UTC.
    pub after: Option<i64>,
    /// Until the start of this day, in UTC.
    pub before: Option<i64>,
    /// An operator asks for something that cannot be, such as `after:someday`.
    pub finds_nothing: bool,
}

impl Query {
    pub fn parse(text: &str) -> Self {
        let text: String = text.chars().take(MAX_LENGTH).collect();
        let mut query = Self::default();
        let mut words: Vec<String> = Vec::new();
        for (name, value) in split(&text) {
            if words.len() == MAX_WORDS {
                break;
            }
            let trimmed = value.trim();
            if name.is_some() && trimmed.is_empty() {
                continue;
            }
            match name.as_deref() {
                Some("from") => words.extend(word(&value, Some("sender"))),
                Some("to") => words.extend(word(&value, Some("recipients"))),
                Some("subject") => words.extend(word(&value, Some("subject"))),
                Some("in") => query.folder = Some(trimmed.to_owned()),
                Some("label") => query.label = Some(trimmed.to_owned()),
                Some("has") => match trimmed.to_lowercase().as_str() {
                    "attachment" | "attachments" | "file" => query.has_files = true,
                    _ => query.finds_nothing = true,
                },
                Some("is") => match trimmed.to_lowercase().as_str() {
                    "unread" => query.read = Some(false),
                    "read" => query.read = Some(true),
                    "starred" => query.starred = true,
                    _ => query.finds_nothing = true,
                },
                Some(name @ ("after" | "before")) => match day(trimmed) {
                    None => query.finds_nothing = true,
                    found if name == "after" => query.after = found,
                    found => query.before = found,
                },
                _ => words.extend(word(&value, None)),
            }
        }
        query.matching = (!words.is_empty()).then(|| words.join(" AND "));
        query
    }
}

fn word(value: &str, column: Option<&str>) -> Option<String> {
    // A string with nothing in it the index knows would make FTS5 refuse the whole expression.
    value.chars().any(char::is_alphanumeric).then(|| {
        let quoted = format!("\"{}\"*", value.replace('\0', "").replace('"', "\"\""));
        match column {
            Some(column) => format!("{column} : {quoted}"),
            None => quoted,
        }
    })
}

/// `2026-12-14` as the start of that day.
fn day(text: &str) -> Option<i64> {
    let parts: Vec<&str> = text.split('-').collect();
    let [year, month, day] = parts.as_slice() else {
        return None;
    };
    let number = |part: &str, length: usize| -> Option<i64> {
        (part.len() == length && part.bytes().all(|b| b.is_ascii_digit()))
            .then(|| part.parse().ok())
            .flatten()
    };
    let (year, month, day) = (number(year, 4)?, number(month, 2)?, number(day, 2)?);
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let longest = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if leap => 29,
        2 => 28,
        _ => return None,
    };
    if year == 0 || !(1..=longest).contains(&day) {
        return None;
    }
    // Days since 1970, with the year beginning in March so the leap day is the last one.
    let shifted = if month <= 2 { year - 1 } else { year };
    let of_year = (153 * ((month + 9) % 12) + 2) / 5 + day - 1;
    let days = 365 * shifted + shifted / 4 - shifted / 100 + shifted / 400 + of_year - 719_468;
    Some(days * DAY_MS)
}

/// Splits at spaces outside quotes. A part is an operator when a known name and a colon start it.
fn split(text: &str) -> Vec<(Option<String>, String)> {
    let mut parts = Vec::new();
    let mut part = String::new();
    let mut name: Option<String> = None;
    let mut quoted = false;
    for letter in text.chars().chain([' ']) {
        if letter == '"' {
            if quoted || !part.is_empty() {
                parts.push((name.take(), std::mem::take(&mut part)));
            }
            quoted = !quoted;
        } else if letter.is_whitespace() && !quoted {
            if !part.is_empty() {
                parts.push((name.take(), std::mem::take(&mut part)));
            }
            name = None;
        } else if letter == ':'
            && !quoted
            && name.is_none()
            && OPERATORS.contains(&part.to_lowercase().as_str())
        {
            name = Some(std::mem::take(&mut part).to_lowercase());
        } else {
            part.push(letter);
        }
    }
    // A quote that was never closed.
    if !part.is_empty() {
        parts.push((name, part));
    }
    parts
}

#[cfg(test)]
mod tests {
    use super::*;

    fn matching(text: &str) -> Option<String> {
        Query::parse(text).matching
    }

    #[test]
    fn words_and_phrases_all_have_to_be_there() {
        assert_eq!(
            matching("beach \"two towels\""),
            Some("\"beach\"* AND \"two towels\"*".to_owned())
        );
        assert_eq!(matching("   "), None);
        assert_eq!(matching("--- !!"), None);
    }

    #[test]
    fn an_operator_narrows_a_word_to_its_column() {
        assert_eq!(
            matching("from:kim TO:\"Sam Reed\" subject:beach"),
            Some(
                "sender : \"kim\"* AND recipients : \"Sam Reed\"* AND subject : \"beach\"*"
                    .to_owned()
            )
        );
    }

    #[test]
    fn the_other_operators_become_conditions() {
        let query = Query::parse(
            "in:archive label:\"To do\" has:attachment is:unread is:starred after:2026-12-01 before:2026-12-14",
        );

        assert_eq!(
            query,
            Query {
                matching: None,
                folder: Some("archive".to_owned()),
                label: Some("To do".to_owned()),
                read: Some(false),
                starred: true,
                has_files: true,
                after: Some(1_796_083_200_000),
                before: Some(1_797_206_400_000),
                finds_nothing: false,
            }
        );
    }

    #[test]
    fn what_cannot_be_finds_nothing() {
        for text in [
            "after:someday",
            "after:2026-13-01",
            "before:2026-02-29",
            "before:2026-1-1",
            "has:cake",
            "is:odd",
        ] {
            assert!(Query::parse(text).finds_nothing, "{text}");
        }
        assert!(!Query::parse("after:2028-02-29 from:").finds_nothing);
    }

    #[test]
    fn syntax_of_the_index_is_only_ever_words() {
        assert_eq!(
            matching("a\" OR b NEAR(c) body:*"),
            Some("\"a\"* AND \" OR b NEAR(c) body:* \"*".to_owned())
        );
        assert_eq!(matching("http://x"), Some("\"http://x\"*".to_owned()));
    }

    #[test]
    fn much_too_much_is_cut() {
        assert_eq!(
            Query::parse(&"a ".repeat(400))
                .matching
                .unwrap()
                .matches("AND")
                .count(),
            29
        );
    }
}
