//! The core's board logic against what the website works out from the same board.
//!
//! The vectors are written by `apps/desktop/src/shared/boards/vectors.test.ts` from the TypeScript the
//! website and the desktop app share. When that changes, this says what has to change here.

use runova_ffi::boards::calendar::{
    LaneBy, Span, TimelineScale, bars_that_fit, dated, lanes_of, moved_by, moved_to, range_of,
    resized, rows_of_week, span_of, ticks_of,
};
use runova_ffi::boards::logic::{self, BoardFilter, WorkEntry};
use runova_ffi::boards::model::{Activity, Assigned, Card, Content, Definition, Field, Place};
use runova_ffi::boards::rules::{self, RuleRole};
use runova_ffi::boards::time::{self, Clock};
use runova_ffi::boards::{activity, markdown};
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

const VECTORS: &str =
    include_str!("../../../../../../packages/protocol/test-vectors/boards-logic-v1.json");

struct Vectors {
    all: Value,
    content: Content,
    clock: Clock,
}

fn vectors() -> Vectors {
    let all: Value = serde_json::from_str(VECTORS).unwrap();
    Vectors {
        content: read(&all["content"]),
        clock: Clock::new(
            time::parse(all["now"].as_str().unwrap()).unwrap(),
            all["zone"].as_str().unwrap(),
        ),
        all,
    }
}

fn read<T: DeserializeOwned>(value: &Value) -> T {
    serde_json::from_value(value.clone()).unwrap_or_else(|e| panic!("{e}: {value}"))
}

/// Every number the way JavaScript has them, so 65536 is 65536.0.
fn plain(value: Value) -> Value {
    match value {
        Value::Number(number) => json!(number.as_f64().unwrap()),
        Value::Array(items) => items.into_iter().map(plain).collect(),
        Value::Object(fields) => fields.into_iter().map(|(k, v)| (k, plain(v))).collect(),
        other => other,
    }
}

#[track_caller]
fn same(ours: impl Serialize, theirs: &Value, what: impl std::fmt::Debug) {
    let ours = plain(serde_json::to_value(ours).unwrap());
    assert_eq!(ours, plain(theirs.clone()), "{what:?}");
}

fn text(value: &Value) -> &str {
    value.as_str().unwrap()
}

impl Vectors {
    fn each(&self, path: &str) -> &Vec<Value> {
        self.all.pointer(path).unwrap().as_array().unwrap()
    }

    fn cards(&self) -> Vec<&Card> {
        self.content.cards.iter().collect()
    }

    fn card(&self, id: &Value) -> &Card {
        let id = id.as_i64().unwrap();
        self.content.cards.iter().find(|c| c.id == id).unwrap()
    }
}

#[test]
fn a_new_board_is_drawn_in_the_runova_green() {
    assert_eq!(logic::BACKGROUNDS[0], ("runova", "Runova"));
}

#[test]
fn dates_read_as_they_do_on_the_website() {
    let v = vectors();
    for each in v.each("/dates/each") {
        let iso = text(&each["iso"]);
        same(v.clock.days_from(iso), &each["days"], iso);
        same(v.clock.due_text(iso), &each["text"], iso);
        same(v.clock.due_state(Some(iso), false), &each["state"], iso);
        let (date, time) = v.clock.to_fields(iso);
        same(json!({"date": date, "time": time}), &each["fields"], iso);
    }
    for each in v.each("/dates/spans") {
        let card = v.card(&each["id"]);
        let said = v
            .clock
            .dates_text(card.start_at.as_deref(), card.due_at.as_deref());
        same(said, &each["text"], &card.title);
    }
    for each in v.each("/dates/fromFields") {
        let iso = v
            .clock
            .from_fields(text(&each["date"]), text(&each["time"]));
        same(iso, &each["iso"], each);
    }
    for each in v.each("/dates/timeOfDay") {
        let minutes = each["minutes"].as_i64().unwrap();
        same(time::time_of_day(minutes), &each["text"], minutes);
        assert_eq!(time::minutes_of(text(&each["text"])), Some(minutes));
    }
}

#[test]
fn rows_get_the_places_the_server_gives_them() {
    let v = vectors();
    let rows: Vec<(i64, f64)> = v
        .each("/order/rows")
        .iter()
        .map(|row| {
            (
                row["id"].as_i64().unwrap(),
                row["position"].as_f64().unwrap(),
            )
        })
        .collect();
    let order: Vec<i64> = logic::in_order(&rows).iter().map(|row| row.0).collect();
    same(order, &v.all["order"]["inOrder"], "in order");
    for each in v.each("/order/positionAt") {
        let place: Place = read(&each["place"]);
        let at = logic::position_at(&rows, place, each["movingId"].as_i64());
        same(at, &each["position"], each);
    }
    let none: [(i64, f64); 0] = [];
    let first = logic::position_at(&none, Place::default(), None);
    same(first, &v.all["order"]["empty"], "the first row");
    for each in v.each("/order/placeAt") {
        let index = each["index"].as_u64().unwrap() as usize;
        same(logic::place_at(&rows, index), &each["place"], index);
    }
    for each in v.each("/order/arranged") {
        let all: Vec<i64> = read(&each["all"]);
        let wanted: Vec<i64> = read(&each["wanted"]);
        same(logic::arranged(&all, &wanted), &each["order"], each);
    }
}

#[test]
fn a_filter_lets_the_same_cards_through() {
    let v = vectors();
    for each in v.each("/filters") {
        let filter: BoardFilter = read(&each["filter"]);
        same(&filter, &each["filter"], "the filter itself");
        same(logic::filter_count(&filter), &each["count"], &filter);
        let ids: Vec<i64> = v
            .cards()
            .iter()
            .filter(|card| logic::matches(card, &filter, &v.clock))
            .map(|card| card.id)
            .collect();
        same(ids, &each["ids"], &filter);
    }
}

#[test]
fn search_terms_come_and_go_the_same() {
    let v = vectors();
    for each in v.each("/search/add") {
        let result = logic::add_operator(text(&each["query"]), text(&each["operator"]));
        same(result, &each["result"], each);
    }
    for each in v.each("/search/remove") {
        let result = logic::remove_operator(text(&each["query"]), text(&each["operator"]));
        same(result, &each["result"], each);
    }
    for each in v.each("/search/words") {
        same(
            logic::search_words(text(&each["query"])),
            &each["words"],
            each,
        );
    }
}

#[test]
fn my_work_is_in_the_same_groups() {
    let v = vectors();
    let work: Assigned = read(&v.all["work"]["assigned"]);
    let groups: Vec<Value> = logic::work_groups(&work, &v.clock)
        .iter()
        .map(|group| {
            let entries: Vec<String> = group
                .entries
                .iter()
                .map(|entry| match entry {
                    WorkEntry::Card(at) => format!("card {}", work.cards[*at].card.id),
                    WorkEntry::Item(at) => format!("item {}", work.items[*at].id),
                })
                .collect();
            json!({"key": group.key, "label": group.label, "entries": entries})
        })
        .collect();
    same(groups, &v.all["work"]["groups"], "the groups");
}

#[test]
fn the_calendar_draws_the_same_weeks() {
    let v = vectors();
    let calendar = &v.all["calendar"];
    let day = calendar["week"]["day"].as_i64().unwrap() as i32;
    same(time::week_of(day, 1), &calendar["week"]["monday"], "Monday");
    same(time::week_of(day, 0), &calendar["week"]["sunday"], "Sunday");
    for each in v.each("/calendar/months") {
        let weeks = time::month_weeks(
            each["year"].as_i64().unwrap() as i16,
            each["month"].as_i64().unwrap() as i8,
            each["first"].as_i64().unwrap() as i32,
        );
        same(weeks, &each["weeks"], "a month");
    }
    same(time::month_text(day), &calendar["texts"]["month"], day);
    same(time::long_day_text(day), &calendar["texts"]["long"], day);
    same(time::short_day_text(day), &calendar["texts"]["short"], day);
    for each in v.each("/calendar/spans") {
        same(span_of(v.card(&each["id"]), &v.clock), &each["span"], each);
    }
    let all = dated(&v.cards(), &v.clock);
    for each in v.each("/calendar/bars") {
        let bars = rows_of_week(&all, each["week"].as_i64().unwrap() as i32);
        same(&bars, &each["bars"], "a week");
        same(bars_that_fit(&bars, 2), &each["fit"], "what fits");
    }
}

#[test]
fn a_card_moved_in_the_calendar_keeps_its_hours() {
    let v = vectors();
    let number = |value: &Value| value.as_i64().unwrap() as i32;
    for each in v.each("/calendar/moved") {
        let change = moved_by(v.card(&each["id"]), number(&each["days"]), &v.clock);
        same(change, &each["change"], each);
    }
    for each in v.each("/calendar/put") {
        let change = moved_to(v.card(&each["id"]), number(&each["day"]), &v.clock);
        same(change, &each["change"], each);
    }
    for each in v.each("/calendar/resized") {
        let start = each["end"] == "start";
        let change = resized(v.card(&each["id"]), start, number(&each["day"]), &v.clock);
        same(change, &each["change"], each);
    }
}

#[test]
fn the_timeline_has_the_same_lanes() {
    let v = vectors();
    same(
        range_of(&v.cards(), &v.clock),
        &v.all["timeline"]["range"],
        "the range",
    );
    for (each, by) in
        v.each("/timeline/lanes")
            .iter()
            .zip([LaneBy::List, LaneBy::Person, LaneBy::Label])
    {
        let lanes = lanes_of(&v.content, &v.cards(), by, |_, _| 2, &v.clock);
        same(lanes, &each["lanes"], by);
    }
    for (each, scale) in v.each("/timeline/ticks").iter().zip([
        TimelineScale::Days,
        TimelineScale::Weeks,
        TimelineScale::Months,
    ]) {
        let range = Span {
            from: 20_790,
            to: 20_830,
        };
        let (months, ticks) = ticks_of(range, scale);
        same(months, &each["months"], scale);
        same(ticks, &each["ticks"], scale);
    }
}

#[test]
fn the_table_and_the_numbers_are_the_same() {
    let v = vectors();
    for each in v.each("/table") {
        let down = each["down"].as_bool().unwrap();
        let ids: Vec<i64> = logic::sort_cards(&v.content, v.cards(), text(&each["by"]), down)
            .iter()
            .map(|card| card.id)
            .collect();
        same(ids, &each["ids"], (&each["by"], down));
    }
    same(
        logic::board_stats(&v.content, &v.cards(), &v.clock),
        &v.all["stats"],
        "the numbers",
    );
}

#[test]
fn values_people_and_colors_read_the_same() {
    let v = vectors();
    for each in v.each("/fields") {
        let field: Field = read(&json!({"type": each["type"], "options": each["options"]}));
        let said = logic::field_text(&field, text(&each["value"]));
        same(said, &each["text"], each);
    }
    for each in v.each("/avatars") {
        let (initials, color) =
            logic::avatar(each["userId"].as_i64().unwrap(), text(&each["name"]));
        same(initials, &each["initials"], each);
        same(color, &each["color"], each);
    }
}

#[test]
fn every_kind_of_history_has_its_words() {
    let v = vectors();
    for each in v.each("/activity") {
        let entry: Activity = read(&each["entry"]);
        same(activity::actor(&entry), &each["actor"], &entry);
        same(activity::text(&entry, false), &each["text"], &entry);
        same(activity::text(&entry, true), &each["here"], &entry);
    }
}

#[test]
fn mentions_go_out_and_come_back() {
    let v = vectors();
    let people = &v.content.people;
    for each in v.each("/mentions/encode") {
        let encoded = logic::encode_mentions(text(&each["text"]), people);
        same(encoded, &each["encoded"], each);
    }
    for each in v.each("/mentions/decode") {
        same(
            logic::decode_mentions(text(&each["text"])),
            &each["decoded"],
            each,
        );
    }
    for each in v.each("/mentions/at") {
        let found = logic::mention_at(text(&each["text"]));
        same(found, &each["at"]["query"], each);
    }
    for each in v.each("/mentions/suggest") {
        let ids: Vec<i64> = logic::suggest_people(people, text(&each["query"]))
            .iter()
            .map(|person| person.user_id)
            .collect();
        same(ids, &each["ids"], each);
    }
}

#[test]
fn rules_are_made_of_the_same_parts_and_say_the_same() {
    let v = vectors();
    let expected = &v.all["rules"];
    let zone = text(&v.all["zone"]);
    for (role, name) in [
        (RuleRole::Trigger, "trigger"),
        (RuleRole::Condition, "condition"),
        (RuleRole::Action, "action"),
    ] {
        same(rules::specs(role), &expected["specs"][name], name);
        let defaults: Vec<Value> = rules::specs(role)
            .iter()
            .map(|spec| json!({"role": name, "part": rules::default_part(spec, &v.content, zone)}))
            .collect();
        let theirs: Vec<Value> = v
            .each("/rules/defaults")
            .iter()
            .filter(|each| each["role"] == name)
            .cloned()
            .collect();
        same(defaults, &Value::Array(theirs), name);
    }
    for each in v.each("/rules/texts") {
        let rule: Definition = read(&each["rule"]);
        same(rules::rule_text(&rule, &v.content), &each["text"], &rule);
        same(rules::rule_problem(&rule), &each["problem"], &rule);
    }
    same(
        rules::ready_rules(&v.content, zone),
        &expected["ready"],
        "the ready-made rules",
    );
    let sorts: Vec<Value> = rules::SORTS
        .iter()
        .map(|(value, label, text)| json!({"value": value, "label": label, "text": text}))
        .collect();
    same(sorts, &expected["sorts"], "the sorts");
    let dues: Vec<Value> = rules::DUE_CONDITIONS
        .iter()
        .map(
            |(value, label, is, not)| json!({"value": value, "label": label, "is": is, "not": not}),
        )
        .collect();
    same(dues, &expected["dues"], "the due conditions");
    let placeholders: Vec<Value> = rules::PLACEHOLDERS
        .iter()
        .map(|(name, label)| json!({"name": name, "label": label}))
        .collect();
    same(placeholders, &expected["placeholders"], "the placeholders");
}

#[test]
fn markdown_becomes_blocks_both_phones_draw() {
    let blocks = markdown::blocks(
        "# Plan\n\nSay **what** it _is_, see [the page](https://example.com/a) or `npm i`.\nNext line.\n\n\
         - one\n- [x] two\n  1. deep\n\n> Quiet <b>please</b>\n\n```ts\nlet a = 1;\n```\n\n---\n\n\
         ![a cat](https://example.com/cat.png) [bad](javascript:alert(1))",
    );
    let shape: Vec<String> = blocks
        .iter()
        .map(|block| {
            let spans: Vec<String> = block
                .spans
                .iter()
                .map(|span| {
                    let mut text = span.text.clone();
                    if span.bold {
                        text = format!("*{text}*");
                    }
                    if span.italic {
                        text = format!("/{text}/");
                    }
                    if span.code {
                        text = format!("`{text}`");
                    }
                    match &span.link {
                        Some(link) => format!("{text}->{link}"),
                        None => text,
                    }
                })
                .collect();
            format!(
                "{:?} {} {:?} {}",
                block.kind,
                block.depth,
                block.marker,
                spans.join("|")
            )
        })
        .collect();

    assert_eq!(
        shape,
        [
            "Heading 1 None Plan",
            "Paragraph 0 None Say |*what*| it |/is/|, see |the page->https://example.com/a| or |`npm i`|.\nNext line.",
            "ListItem 1 Some(\"\u{2022}\") one",
            "ListItem 1 Some(\"\u{2713}\") two",
            "ListItem 2 Some(\"1.\") deep",
            "Quote 1 None Quiet |<b>|please|</b>",
            "Code 0 None let a = 1;",
            "Rule 0 None ",
            "Paragraph 0 None a cat->https://example.com/cat.png| bad",
        ]
    );
}

#[test]
fn markdown_that_never_ends_is_cut_off() {
    let blocks = markdown::blocks(&"- a\n".repeat(50_000));
    assert!(blocks.len() <= 2_000);
}
