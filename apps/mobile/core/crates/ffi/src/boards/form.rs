//! The rule editor as a form: every part of a rule becomes fields to fill in, so a screen draws
//! fields and knows nothing of rules.

use super::draw::choice;
use super::logic::{COLORS, in_order, label_name};
use super::model::{Content, Definition, Part, Rule};
use super::rules::{
    self, DUE_CONDITIONS, RuleRole, SORTS, Spec, default_part, length_text, rule_problem,
    rule_text, spec_of, specs,
};
use super::time::{Clock, WEEKDAYS, minutes_of, time_of_day};
use super::view::{
    BoardRuleView, ChoiceView, RuleEditorView, RuleFieldKind, RuleFieldView, RulePartView,
};
use serde_json::{Value, json};

/// A rule being written.
#[derive(Debug, Clone, Default)]
pub(crate) struct Draft {
    pub id: Option<i64>,
    pub name: String,
    pub rule: Definition,
    /// Saving was tried, so what is missing is said from now on.
    pub tried: bool,
    pub saving: bool,
    pub refused: Option<String>,
}

const MOST_PARTS: usize = 10;

/// Around a due date: before it when negative.
const DUE_OFFSETS: [i64; 11] = [
    -10_080, -2_880, -1_440, -240, -60, -10, 0, 60, 1_440, 2_880, 10_080,
];

const UNITS: [(&str, &str); 4] = [
    ("day", "Every day"),
    ("weekday", "Every weekday"),
    ("week", "Every week"),
    ("month", "Every month"),
];

impl Draft {
    /// A first one to change: a card that gets to the last list is done.
    pub fn new(content: &Content, zone: &str) -> Self {
        let of = |role| default_part(&specs(role)[0], content, zone);
        Self {
            rule: Definition {
                trigger: of(RuleRole::Trigger),
                conditions: Vec::new(),
                actions: vec![rules::part("complete")],
            },
            ..Self::default()
        }
    }

    pub fn of(rule: &Rule) -> Self {
        Self {
            id: Some(rule.id),
            name: rule.name.clone(),
            rule: rule.definition.clone(),
            ..Self::default()
        }
    }

    fn part_mut(&mut self, role: RuleRole, index: u32) -> Option<&mut Part> {
        match role {
            RuleRole::Trigger => Some(&mut self.rule.trigger),
            RuleRole::Condition => self.rule.conditions.get_mut(index as usize),
            RuleRole::Action => self.rule.actions.get_mut(index as usize),
        }
    }

    pub fn pick(&mut self, role: RuleRole, index: u32, kind: &str, content: &Content, zone: &str) {
        if let Some(spec) = spec_of(role, kind)
            && let Some(part) = self.part_mut(role, index)
        {
            let not = part.not.filter(|_| role == RuleRole::Condition);
            *part = Part {
                not,
                ..default_part(spec, content, zone)
            };
        }
    }

    pub fn add(&mut self, role: RuleRole, content: &Content, zone: &str) {
        let made = default_part(&specs(role)[0], content, zone);
        let parts = match role {
            RuleRole::Trigger => return,
            RuleRole::Condition => &mut self.rule.conditions,
            RuleRole::Action => &mut self.rule.actions,
        };
        if parts.len() < MOST_PARTS {
            parts.push(made);
        }
    }

    pub fn remove(&mut self, role: RuleRole, index: u32) {
        let parts = match role {
            RuleRole::Trigger => return,
            RuleRole::Condition => &mut self.rule.conditions,
            RuleRole::Action => &mut self.rule.actions,
        };
        if (index as usize) < parts.len() {
            parts.remove(index as usize);
        }
    }

    pub fn turn(&mut self, index: u32, not: bool) {
        if let Some(part) = self.part_mut(RuleRole::Condition, index) {
            part.not = not.then_some(true);
        }
    }

    pub fn set(&mut self, role: RuleRole, index: u32, key: &str, value: &str) {
        let Some(part) = self.part_mut(role, index) else {
            return;
        };
        let text = Some(value.to_owned()).filter(|value| !value.is_empty());
        let number = value.trim().parse::<i64>().ok();
        match key {
            "listId" => part.list_id = number,
            "fromListId" => part.from_list_id = number,
            "labelId" => part.label_id = number,
            "userId" => part.user_id = number,
            "fieldId" => {
                part.field_id = number;
                part.value = None;
            }
            "cardId" => part.card_id = number,
            "text" => part.text = text,
            "value" => part.value = text,
            "place" => part.place = text,
            "color" => part.color = text,
            "unit" => {
                part.unit = text;
                part.day = match value {
                    "week" | "month" => Some(1),
                    _ => None,
                };
            }
            "every" => part.every = number.filter(|every| *every > 1),
            "day" => part.day = number,
            "days" => part.days = number,
            "minutes" => part.minutes = number.or_else(|| minutes_of(value)),
            "items" => {
                part.items = Some(value.lines().map(str::to_owned).collect::<Vec<_>>());
            }
            _ => {}
        }
    }

    /// The body a save sends, or what is still missing.
    pub fn body(&self) -> Result<Value, String> {
        if self.name.trim().is_empty() {
            return Err("Give the rule a name.".to_owned());
        }
        if let Some(problem) = rule_problem(&self.rule) {
            return Err(problem.text);
        }
        let mut rule = self.rule.clone();
        for part in rule
            .conditions
            .iter_mut()
            .chain(&mut rule.actions)
            .chain([&mut rule.trigger])
        {
            if let Some(items) = part.items.as_mut() {
                items.retain(|item| !item.trim().is_empty());
            }
        }
        Ok(json!({
            "name": self.name.trim(),
            "trigger": rule.trigger,
            "conditions": rule.conditions,
            "actions": rule.actions,
        }))
    }

    pub fn view(&self, content: &Content) -> RuleEditorView {
        let problem = self.tried.then(|| rule_problem(&self.rule)).flatten();
        let part = |role: RuleRole, index: usize, at: String, part: &Part| RulePartView {
            problem: problem
                .as_ref()
                .filter(|problem| problem.at == at)
                .map(|problem| problem.text.clone()),
            ..part_view(role, index, part, content)
        };
        let parts = |role: RuleRole, name: &str, parts: &[Part]| {
            parts
                .iter()
                .enumerate()
                .map(|(index, each)| part(role, index, format!("{name}[{index}]"), each))
                .collect()
        };
        RuleEditorView {
            id: self.id,
            name: self.name.clone(),
            sentence: rule_text(&self.rule, content),
            trigger: part(
                RuleRole::Trigger,
                0,
                "trigger".to_owned(),
                &self.rule.trigger,
            ),
            conditions: parts(RuleRole::Condition, "conditions", &self.rule.conditions),
            actions: parts(RuleRole::Action, "actions", &self.rule.actions),
            triggers: kinds(RuleRole::Trigger),
            condition_kinds: kinds(RuleRole::Condition),
            action_kinds: kinds(RuleRole::Action),
            problem: self
                .refused
                .clone()
                .or_else(|| self.tried.then(|| self.body().err()).flatten()),
            saving: self.saving,
        }
    }
}

fn kinds(role: RuleRole) -> Vec<ChoiceView> {
    specs(role)
        .iter()
        .map(|spec| ChoiceView {
            group: spec.group.to_owned(),
            ..choice(spec.kind, spec.label)
        })
        .collect()
}

fn painted(value: impl ToString, label: &str, color: Option<&str>) -> ChoiceView {
    ChoiceView {
        color: color.map(str::to_owned),
        ..choice(value, label)
    }
}

/// What leaving a field empty means, in the words of where it is.
fn empty_label(kind: &str, key: &str) -> &'static str {
    match (kind, key) {
        (_, "listId") => "Any list",
        (_, "fromListId") => "Any list",
        ("remove-label", "labelId") => "Every label",
        (_, "labelId") => "Any label",
        ("add-member", "userId") => "Whoever did it",
        ("remove-member", "userId") => "Everyone",
        ("notify", "userId") => "Everyone on it",
        (_, "userId") => "Anyone",
        (_, "cardId") => "No template",
        (_, "color") => "No color",
        ("set-field", "value") => "Nothing",
        ("field", "value") => "Anything",
        (_, "value") => "Any change",
        _ => "None",
    }
}

fn field_view(spec: &Spec, key: &str, part: &Part, content: &Content) -> Option<RuleFieldView> {
    let mut kind = RuleFieldKind::Choice;
    let mut options: Vec<ChoiceView> = Vec::new();
    let id = |id: Option<i64>| id.map_or(String::new(), |id| id.to_string());
    let text = |text: &Option<String>| text.clone().unwrap_or_default();
    let lists = || {
        in_order(&content.lists)
            .into_iter()
            .filter(|list| list.archived_at.is_none())
            .map(|list| painted(list.id, &list.name, list.color.as_deref()))
            .collect()
    };
    let (label, value) = match key {
        "listId" => {
            options = lists();
            let label = if spec.kind == "card-moved" {
                "To"
            } else {
                "List"
            };
            (label, id(part.list_id))
        }
        "fromListId" => {
            options = lists();
            ("From", id(part.from_list_id))
        }
        "labelId" => {
            options = in_order(&content.labels)
                .into_iter()
                .map(|label| painted(label.id, label_name(label), Some(&label.color)))
                .collect();
            ("Label", id(part.label_id))
        }
        "userId" => {
            options = content
                .people
                .iter()
                .map(|person| choice(person.user_id, &person.display_name))
                .collect();
            ("Person", id(part.user_id))
        }
        "fieldId" => {
            options = in_order(&content.fields)
                .into_iter()
                .map(|field| choice(field.id, &field.name))
                .collect();
            ("Field", id(part.field_id))
        }
        "cardId" => {
            options = content
                .cards
                .iter()
                .filter(|card| card.is_template)
                .map(|card| choice(card.id, &card.title))
                .collect();
            ("Copy of", id(part.card_id))
        }
        "text" => {
            kind = match spec.kind {
                "comment" | "notify" => RuleFieldKind::LongText,
                _ => RuleFieldKind::Text,
            };
            let label = match spec.kind {
                "add-checklist" => "Name",
                "create-card" => "Title",
                "checklist-completed" => "With this in its name",
                "comment-added" | "text" => "With this in it",
                _ => "Text",
            };
            (label, text(&part.text))
        }
        "value" => {
            if spec.kind == "due" {
                options = DUE_CONDITIONS
                    .iter()
                    .map(|(value, label, ..)| choice(value, label))
                    .collect();
            } else if spec.kind == "sort-list" {
                options = SORTS
                    .iter()
                    .map(|(value, label, _)| choice(value, label))
                    .collect();
            } else {
                let field = content
                    .fields
                    .iter()
                    .find(|field| Some(field.id) == part.field_id)?;
                match field.kind.as_str() {
                    "checkbox" => {
                        options = vec![choice("true", "Ticked"), choice("false", "Not ticked")];
                    }
                    "select" => {
                        options = field
                            .options
                            .iter()
                            .map(|each| painted(&each.id, &each.name, each.color.as_deref()))
                            .collect();
                    }
                    "number" => kind = RuleFieldKind::Number,
                    _ => kind = RuleFieldKind::Text,
                }
            }
            let label = if spec.kind == "sort-list" { "By" } else { "Is" };
            (label, text(&part.value))
        }
        "place" => {
            options = vec![
                choice("top", "At the top"),
                choice("bottom", "At the bottom"),
            ];
            let place = part.place.clone().unwrap_or_else(|| "bottom".to_owned());
            return Some(RuleFieldView {
                key: key.to_owned(),
                label: "Where".to_owned(),
                kind,
                value: place,
                options,
            });
        }
        "color" => {
            options = COLORS
                .iter()
                .map(|(name, label)| painted(name, label, Some(name)))
                .collect();
            ("Color", text(&part.color))
        }
        "unit" => {
            options = UNITS
                .iter()
                .map(|(unit, label)| choice(unit, label))
                .collect();
            ("How often", text(&part.unit))
        }
        "every" => {
            if part.unit.as_deref() == Some("weekday") {
                return None;
            }
            kind = RuleFieldKind::Number;
            let label = match part.unit.as_deref() {
                Some("week") => "Every so many weeks",
                Some("month") => "Every so many months",
                _ => "Every so many days",
            };
            (label, part.every.unwrap_or(1).to_string())
        }
        "day" => match part.unit.as_deref() {
            Some("week") => {
                // Monday first, as the calendar has it.
                options = (1..8)
                    .map(|day| choice(day % 7, WEEKDAYS[day % 7]))
                    .collect();
                ("On", id(part.day))
            }
            Some("month") => {
                kind = RuleFieldKind::Number;
                ("On day", id(part.day))
            }
            _ => return None,
        },
        "days" => {
            kind = RuleFieldKind::Number;
            let label = if spec.kind == "idle" {
                "For so many days"
            } else {
                "Days from then"
            };
            (label, id(part.days))
        }
        "minutes" if spec.kind == "due" => {
            let offset = part.minutes.unwrap_or(0);
            let known = DUE_OFFSETS.contains(&offset).then_some(offset);
            options = DUE_OFFSETS
                .into_iter()
                .chain(known.is_none().then_some(offset))
                .map(|minutes| {
                    let label = match minutes {
                        0 => "When it is due".to_owned(),
                        minutes if minutes < 0 => format!("{} before", length_text(-minutes)),
                        minutes => format!("{} after", length_text(minutes)),
                    };
                    choice(minutes, &label)
                })
                .collect();
            ("When", offset.to_string())
        }
        "minutes" => {
            kind = RuleFieldKind::Time;
            ("At", part.minutes.map_or(String::new(), time_of_day))
        }
        "items" => {
            kind = RuleFieldKind::Lines;
            let lines = part.items.as_deref().unwrap_or_default().join("\n");
            ("Items, one on each line", lines)
        }
        // The time zone is the phone's own, and nothing to fill in.
        _ => return None,
    };
    if kind == RuleFieldKind::Choice && spec.may_be_empty(key) {
        options.insert(0, choice("", empty_label(spec.kind, key)));
    }
    Some(RuleFieldView {
        key: key.to_owned(),
        label: label.to_owned(),
        kind,
        value,
        options,
    })
}

fn part_view(role: RuleRole, index: usize, part: &Part, content: &Content) -> RulePartView {
    let spec = spec_of(role, &part.kind);
    RulePartView {
        role,
        index: index as u32,
        kind: part.kind.clone(),
        label: spec
            .map_or("Something this version does not know", |spec| spec.label)
            .to_owned(),
        not: (role == RuleRole::Condition).then_some(part.not == Some(true)),
        fields: spec
            .map(|spec| {
                spec.fields
                    .split(' ')
                    .filter(|name| !name.is_empty())
                    .filter_map(|name| field_view(spec, name.trim_end_matches('?'), part, content))
                    .collect()
            })
            .unwrap_or_default(),
        problem: None,
    }
}

/// A time in the middle of a sentence: "yesterday 11:30".
fn inside(text: String) -> String {
    for day in ["Today", "Tomorrow", "Yesterday"] {
        if let Some(rest) = text.strip_prefix(day) {
            return day.to_lowercase() + rest;
        }
    }
    text
}

pub(crate) fn rule_view(rule: &Rule, content: &Content, clock: &Clock) -> BoardRuleView {
    let detail = match (&rule.problem, rule.enabled) {
        (Some(problem), _) => problem.clone(),
        (None, false) => "Turned off".to_owned(),
        (None, true) => {
            let ran = match rule.run_count {
                0 => "Has not run yet".to_owned(),
                1 => "Ran once".to_owned(),
                count => format!("Ran {count} times"),
            };
            let last = rule
                .last_run_at
                .as_deref()
                .map(|at| format!(", last {}", inside(clock.ago(at))));
            let next = rule
                .next_run_at
                .as_deref()
                .map(|at| format!(", next {}", inside(clock.due_text(at))));
            ran + &last.unwrap_or_default() + &next.unwrap_or_default()
        }
    };
    BoardRuleView {
        id: rule.id,
        name: rule.name.clone(),
        sentence: rule_text(&rule.definition, content),
        enabled: rule.enabled,
        detail,
        broken: rule.problem.is_some(),
    }
}
