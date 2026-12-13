//! Where a card's dates put it: the bars of a month and the lanes of the timeline, and what its
//! dates become when it is moved there.

use super::logic::{by_place, in_order, label_name};
use super::model::{Card, Content};
use super::time::{Clock, date_of, month_days, month_text, parse, short_day_text, weekday};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Span {
    pub from: i32,
    pub to: i32,
}

/// What a move changes of a card's dates.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DateChange {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub start_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub due_at: Option<String>,
}

/// The hours a date gets that had none: a working day.
const START_HOUR: i64 = 9;
const DUE_HOUR: i64 = 17;

/// The days a card is on, or none without a date.
pub fn span_of(card: &Card, clock: &Clock) -> Option<Span> {
    let to = clock.day_of(card.due_at.as_deref().or(card.start_at.as_deref())?)?;
    let from = card.start_at.as_deref().and_then(|at| clock.day_of(at));
    Some(Span {
        from: from.map_or(to, |from| from.min(to)),
        to,
    })
}

/// What changes when a card moves by whole days, or none when nothing does.
pub fn moved_by(card: &Card, days: i32, clock: &Clock) -> Option<DateChange> {
    let moved = |iso: &Option<String>, hour| {
        let iso = iso.as_deref()?;
        Some(clock.on_day(clock.day_of(iso)? + days, Some(iso), hour))
    };
    let change = DateChange {
        start_at: moved(&card.start_at, START_HOUR),
        due_at: moved(&card.due_at, DUE_HOUR),
    };
    (days != 0 && change != DateChange::default()).then_some(change)
}

/// A card put on a day: it starts there, as long as it was. One without dates becomes due.
pub fn moved_to(card: &Card, day: i32, clock: &Clock) -> Option<DateChange> {
    match span_of(card, clock) {
        Some(span) => moved_by(card, day - span.from, clock),
        None => Some(DateChange {
            start_at: None,
            due_at: Some(clock.on_day(day, None, DUE_HOUR)),
        }),
    }
}

/// One end of a card pulled to a day. It stops at the other end.
pub fn resized(card: &Card, start: bool, day: i32, clock: &Clock) -> Option<DateChange> {
    let span = span_of(card, clock)?;
    let later = |a: &str, b: &str| parse(a) > parse(b);
    if start {
        let to = day.min(span.to);
        if to == span.from {
            return None;
        }
        let at = clock.on_day(to, card.start_at.as_deref(), START_HOUR);
        // On one day the hours can still be the wrong way round.
        let due = card.due_at.clone().filter(|due| later(&at, due));
        return Some(DateChange {
            start_at: due.or(Some(at)),
            due_at: None,
        });
    }
    let to = day.max(span.from);
    if to == span.to {
        return None;
    }
    let at = clock.on_day(to, card.due_at.as_deref(), DUE_HOUR);
    let start = card.start_at.clone().filter(|start| later(start, &at));
    Some(DateChange {
        start_at: None,
        due_at: start.or(Some(at)),
    })
}

/// A card's part of a week: from and to are places in it, 0 to 6.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct WeekBar {
    pub id: i64,
    pub row: usize,
    pub from: i32,
    pub to: i32,
    /// Whether its first day is in this week, and its last.
    pub starts: bool,
    pub ends: bool,
}

/// The first row with nothing in it from a day on, which is then taken up to another.
fn take_row(ends: &mut Vec<i32>, from: i32, to: i32) -> usize {
    let row = ends
        .iter()
        .position(|end| *end < from)
        .unwrap_or(ends.len());
    if row == ends.len() {
        ends.push(to);
    } else {
        ends[row] = to;
    }
    row
}

/// The cards that have dates, the first to start and then the longest at the top.
pub fn dated<'a>(cards: &[&'a Card], clock: &Clock) -> Vec<(&'a Card, Span)> {
    let mut all: Vec<(&Card, Span)> = cards
        .iter()
        .filter_map(|card| Some((*card, span_of(card, clock)?)))
        .collect();
    all.sort_by(|(a, x), (b, y)| {
        (x.from.cmp(&y.from))
            .then(y.to.cmp(&x.to))
            .then(a.due_at.cmp(&b.due_at))
            .then(a.id.cmp(&b.id))
    });
    all
}

/// The bars of one week, in as few rows as they need.
pub fn rows_of_week(dated: &[(&Card, Span)], first: i32) -> Vec<WeekBar> {
    let last = first + 6;
    let mut ends = Vec::new();
    dated
        .iter()
        .filter(|(_, span)| span.to >= first && span.from <= last)
        .map(|(card, span)| {
            let (from, to) = (span.from.max(first), span.to.min(last));
            WeekBar {
                id: card.id,
                row: take_row(&mut ends, from, to),
                from: from - first,
                to: to - first,
                starts: span.from >= first,
                ends: span.to <= last,
            }
        })
        .collect()
}

/// The bars of a week that are drawn when a day has room for so many. A day with more than that
/// keeps its last line to say how many are left, and the days beside it use theirs.
pub fn bars_that_fit(bars: &[WeekBar], room: usize) -> Vec<WeekBar> {
    let over = |bar: &WeekBar| {
        bars.iter()
            .any(|each| each.row >= room && each.from <= bar.to && each.to >= bar.from)
    };
    bars.iter()
        .copied()
        .filter(|bar| bar.row + 1 < room || (bar.row + 1 == room && !over(bar)))
        .collect()
}

// ---- Timeline

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, uniffi::Enum)]
pub enum LaneBy {
    #[default]
    List,
    Person,
    Label,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, uniffi::Enum)]
pub enum TimelineScale {
    Days,
    #[default]
    Weeks,
    Months,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Bar {
    pub id: i64,
    pub from: i32,
    pub to: i32,
    /// Where in its lane it is drawn, 0 at the top.
    pub row: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Lane {
    /// Of the list, person or label. 0 is for cards with nobody on them, or without a label.
    pub id: i64,
    pub name: String,
    pub color: Option<String>,
    pub bars: Vec<Bar>,
    pub rows: usize,
}

/// The lanes that have something in them, in the board's own order, with what has none last.
/// `room` is how many days after a bar nothing may start, where its title is written beside it.
pub fn lanes_of(
    content: &Content,
    cards: &[&Card],
    by: LaneBy,
    room: impl Fn(&Card, Span) -> i32,
    clock: &Clock,
) -> Vec<Lane> {
    let lanes: Vec<(i64, &str, Option<&str>)> = match by {
        LaneBy::List => in_order(&content.lists)
            .into_iter()
            .map(|list| (list.id, list.name.as_str(), list.color.as_deref()))
            .collect(),
        LaneBy::Person => content
            .people
            .iter()
            .map(|person| (person.user_id, person.display_name.as_str(), None))
            .chain([(0, "Nobody", None)])
            .collect(),
        LaneBy::Label => in_order(&content.labels)
            .into_iter()
            .map(|label| (label.id, label_name(label), Some(label.color.as_str())))
            .chain([(0, "No label", None)])
            .collect(),
    };
    let on = |card: &Card, lane: i64| {
        let ids = match by {
            LaneBy::List => return card.list_id == lane,
            LaneBy::Person => &card.member_ids,
            LaneBy::Label => &card.label_ids,
        };
        if lane != 0 {
            return ids.contains(&lane);
        }
        !ids.iter()
            .any(|id| lanes.iter().any(|(known, ..)| known == id))
    };
    let all = dated(cards, clock);
    lanes
        .iter()
        .filter_map(|(id, name, color)| {
            let mut ends = Vec::new();
            let bars: Vec<Bar> = all
                .iter()
                .filter(|(card, _)| on(card, *id))
                .map(|(card, span)| Bar {
                    id: card.id,
                    from: span.from,
                    to: span.to,
                    row: take_row(&mut ends, span.from, span.to + room(card, *span)),
                })
                .collect();
            (!bars.is_empty()).then(|| Lane {
                id: *id,
                name: (*name).to_owned(),
                color: color.map(str::to_owned),
                bars,
                rows: ends.len(),
            })
        })
        .collect()
}

/// The most it goes back and forward from today, so one wrong year does not stretch it.
const MOST_BACK: i32 = 365;
const MOST_AHEAD: i32 = 730;

/// The days the timeline has: all of its cards, some room around them, and today.
pub fn range_of(cards: &[&Card], clock: &Clock) -> Span {
    let today = clock.today();
    let spans: Vec<Span> = cards.iter().filter_map(|c| span_of(c, clock)).collect();
    let first = spans.iter().map(|span| span.from).min().unwrap_or(today);
    let last = spans.iter().map(|span| span.to).max().unwrap_or(today);
    Span {
        from: (first.min(today) - 14).max(today - MOST_BACK),
        to: (last.max(today) + 42).min(today + MOST_AHEAD),
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct MonthTick {
    pub day: i32,
    pub days: i32,
    pub label: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DayTick {
    pub day: i32,
    pub label: String,
}

/// The months over the timeline, and what is under them: each day, or each Monday.
pub fn ticks_of(range: Span, scale: TimelineScale) -> (Vec<MonthTick>, Vec<DayTick>) {
    let mut months = Vec::new();
    let mut day = range.from;
    while day <= range.to {
        let date = date_of(day);
        let next = month_days(date.year(), date.month()).1;
        let days = next.min(range.to + 1) - day;
        months.push(MonthTick {
            day,
            days,
            label: month_text(day),
        });
        day += days;
    }
    let ticks = (range.from..=range.to)
        .filter_map(|day| {
            let label = match scale {
                TimelineScale::Days => date_of(day).day().to_string(),
                TimelineScale::Weeks if weekday(day) == 1 => short_day_text(day),
                _ => return None,
            };
            Some(DayTick { day, label })
        })
        .collect();
    (months, ticks)
}

/// The cards of a list as they are on the board.
pub fn cards_in<'a>(cards: &[&'a Card], list_id: i64) -> Vec<&'a Card> {
    let mut own: Vec<&Card> = cards
        .iter()
        .copied()
        .filter(|card| card.list_id == list_id)
        .collect();
    own.sort_by(|a, b| by_place(*a, *b));
    own
}
