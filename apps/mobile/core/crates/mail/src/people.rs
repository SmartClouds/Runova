//! People on messages: how they are written, read and named.

use crate::accounts::{initials, tone};
use crate::api::Person;
use crate::view::PersonView;
use std::collections::HashSet;

const LONGEST_ENDING: usize = 63;

/// How an address is written by itself, as far as a person can get it wrong. The server looks closely.
pub fn is_address(text: &str) -> bool {
    let is_part = |part: &str| {
        !part.is_empty() && !part.contains(|c: char| c.is_whitespace() || "@<>(),;:\"".contains(c))
    };
    let Some((local, domain)) = text.split_once('@') else {
        return false;
    };
    let Some((before, ending)) = domain.rsplit_once('.') else {
        return false;
    };
    is_part(local)
        && is_part(before)
        && is_part(ending)
        && (2..=LONGEST_ENDING).contains(&ending.chars().count())
}

pub fn name_of(person: &Person) -> &str {
    person
        .name
        .as_deref()
        .filter(|name| !name.is_empty())
        .unwrap_or(&person.address)
}

/// The first name, where there is a name with more than one.
pub fn short_name(person: &Person) -> &str {
    let first = person
        .name
        .as_deref()
        .and_then(|name| name.split([' ', ',', '\t']).find(|part| !part.is_empty()));
    first.unwrap_or_else(|| {
        person
            .address
            .split('@')
            .next()
            .filter(|local| !local.is_empty())
            .unwrap_or(&person.address)
    })
}

pub fn written(person: &Person) -> String {
    match person.name.as_deref().filter(|name| !name.is_empty()) {
        Some(name) => format!("{name} <{}>", person.address),
        None => person.address.clone(),
    }
}

pub fn written_all(people: &[Person]) -> String {
    people.iter().map(written).collect::<Vec<_>>().join(", ")
}

/// Reads what somebody typed or pasted: `Kim Moss <kim@example.org>, lee@example.org; ...`
pub fn read_people(text: &str) -> Vec<Person> {
    let mut people = Vec::new();
    let mut part = String::new();
    let mut is_quoted = false;
    for letter in text.chars().chain([',']) {
        if letter == '"' {
            is_quoted = !is_quoted;
        }
        if !is_quoted && matches!(letter, ',' | ';' | '\n') {
            people.extend(read_person(&std::mem::take(&mut part)));
        } else {
            part.push(letter);
        }
    }
    // A quote that was never closed.
    people.extend(read_person(part.trim_end_matches(',')));
    people
}

fn read_person(text: &str) -> Option<Person> {
    let text = text.trim();
    if text.is_empty() {
        return None;
    }
    if let Some((name, rest)) = text.split_once('<')
        && let Some(address) = rest.strip_suffix('>')
        && !address.trim().is_empty()
    {
        let name = name.trim().trim_matches('"').trim();
        return Some(Person {
            name: (!name.is_empty()).then(|| name.to_owned()),
            address: address.trim().to_lowercase(),
        });
    }
    Some(Person {
        name: None,
        address: text.to_lowercase(),
    })
}

/// One of each, in the order they came.
pub fn unique(people: impl IntoIterator<Item = Person>) -> Vec<Person> {
    let mut seen = HashSet::new();
    people
        .into_iter()
        .filter(|person| seen.insert(person.address.to_lowercase()))
        .collect()
}

/// The people of a conversation in the width of a column: "Kim, me, Lee".
pub fn who_is_in(people: &[Person], own: &HashSet<String>) -> String {
    let is_me = |person: &Person| own.contains(&person.address.to_lowercase());
    if let [only] = people {
        return if is_me(only) {
            "me".to_owned()
        } else {
            name_of(only).to_owned()
        };
    }
    let names: Vec<&str> = people
        .iter()
        .map(|one| if is_me(one) { "me" } else { short_name(one) })
        .collect();
    match names.as_slice() {
        [first, .., before, last] if names.len() > 4 => {
            format!("{first}, \u{2026}, {before}, {last}")
        }
        _ => names.join(", "),
    }
}

pub fn view_of(person: &Person, own: &HashSet<String>) -> PersonView {
    PersonView {
        name: name_of(person).to_owned(),
        address: person.address.clone(),
        initials: initials(person.name.as_deref().unwrap_or_default(), &person.address),
        tone: tone(&person.address),
        is_me: own.contains(&person.address.to_lowercase()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn person(name: &str, address: &str) -> Person {
        Person {
            name: (!name.is_empty()).then(|| name.to_owned()),
            address: address.to_owned(),
        }
    }

    #[test]
    fn an_address_has_a_name_and_a_domain() {
        for good in ["a@b.co", "kim.moss+x@mail.example.org", "é@exämple.de"] {
            assert!(is_address(good), "{good}");
        }
        for bad in [
            "", "kim", "kim@", "@b.co", "a@b", "a@b.c", "a b@c.de", "a@b@c.de", "a@.de",
            "<a@b.de>", "a,b@c.de",
        ] {
            assert!(!is_address(bad), "{bad}");
        }
    }

    #[test]
    fn what_was_pasted_becomes_people() {
        assert_eq!(
            read_people(
                "Kim Moss <Kim@Example.org>, lee@example.org;\"Reed, Sam\" <sam@example.com>\n ,;"
            ),
            [
                person("Kim Moss", "kim@example.org"),
                person("", "lee@example.org"),
                person("Reed, Sam", "sam@example.com"),
            ]
        );
        assert_eq!(
            read_people("\"never closed"),
            [person("", "\"never closed")]
        );
        assert_eq!(read_people("Kim <>"), [person("", "kim <>")]);
        assert!(read_people("").is_empty());
    }

    #[test]
    fn a_conversation_names_its_people_shortly() {
        let own = HashSet::from(["sam@example.com".to_owned()]);
        let (kim, lee) = (person("Kim Moss", "kim@x.org"), person("", "lee@x.org"));
        let sam = person("Sam Reed", "Sam@example.com");

        assert_eq!(who_is_in(std::slice::from_ref(&kim), &own), "Kim Moss");
        assert_eq!(who_is_in(std::slice::from_ref(&sam), &own), "me");
        assert_eq!(
            who_is_in(&[kim.clone(), sam.clone(), lee.clone()], &own),
            "Kim, me, lee"
        );
        assert_eq!(
            who_is_in(&[kim.clone(), lee.clone(), lee.clone(), sam, kim], &own),
            "Kim, \u{2026}, me, Kim"
        );
        assert_eq!(who_is_in(&[], &own), "");
    }

    #[test]
    fn one_of_each_stays() {
        let people = [
            person("Kim", "kim@x.org"),
            person("", "lee@x.org"),
            person("", "KIM@x.org"),
        ];

        assert_eq!(unique(people.clone()), people[..2]);
    }
}
