//! Dates where the person is. A day is a whole number, how many since 1970 by the calendar there,
//! so it is always one more than the one before it, whatever the clocks do that night.

use jiff::civil::{Date, Weekday};
use jiff::tz::TimeZone;
use jiff::{SignedDuration, Timestamp, Unit, ZonedDateTime};
use serde::Serialize;

/// What time it is, and where.
#[derive(Debug, Clone)]
pub struct Clock {
    pub now: Timestamp,
    pub zone: TimeZone,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum DueState {
    Done,
    Overdue,
    /// Within a day.
    Soon,
    Later,
}

const MONTHS: [&str; 12] = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];
const LONG_MONTHS: [&str; 12] = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
];
/// 0 is Sunday.
pub const WEEKDAYS: [&str; 7] = [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
];

const EPOCH: Date = Date::constant(1970, 1, 1);

pub fn parse(iso: &str) -> Option<Timestamp> {
    iso.parse().ok()
}

pub fn iso(at: Timestamp) -> String {
    format!("{at:.3}")
}

pub fn date_of(day: i32) -> Date {
    EPOCH
        .checked_add(SignedDuration::from_hours(i64::from(day) * 24))
        .unwrap_or(EPOCH)
}

pub fn day_number(date: Date) -> i32 {
    date.since((Unit::Day, EPOCH))
        .map_or(0, |span| span.get_days())
}

/// 0 is Sunday.
pub fn weekday(day: i32) -> i32 {
    i32::from(date_of(day).weekday().to_sunday_zero_offset())
}

pub fn month_text(day: i32) -> String {
    let date = date_of(day);
    format!("{} {}", LONG_MONTHS[month_index(date)], date.year())
}

/// "Sunday, December 13, 2026", for a screen reader.
pub fn long_day_text(day: i32) -> String {
    let date = date_of(day);
    let month = LONG_MONTHS[month_index(date)];
    let name = WEEKDAYS[weekday(day) as usize];
    format!("{name}, {month} {}, {}", date.day(), date.year())
}

pub fn short_day_text(day: i32) -> String {
    let date = date_of(day);
    format!("{} {}", MONTHS[month_index(date)], date.day())
}

pub fn full_day_text(date: Date) -> String {
    format!(
        "{} {}, {}",
        MONTHS[month_index(date)],
        date.day(),
        date.year()
    )
}

fn month_index(date: Date) -> usize {
    date.month() as usize - 1
}

/// The first day of a month, and of the one after it.
pub fn month_days(year: i16, month: i8) -> (i32, i32) {
    let first = Date::new(year, month, 1).unwrap_or(EPOCH);
    let next = if month == 12 {
        Date::new(year + 1, 1, 1)
    } else {
        Date::new(year, month + 1, 1)
    };
    (day_number(first), day_number(next.unwrap_or(EPOCH)))
}

/// The seven days of a week. `first` is the weekday it starts on, 1 for Monday.
pub fn week_of(day: i32, first: i32) -> [i32; 7] {
    let start = day - (weekday(day) - first).rem_euclid(7);
    std::array::from_fn(|index| start + index as i32)
}

/// A month as whole weeks, with the days around it that fill the first and the last one.
pub fn month_weeks(year: i16, month: i8, first: i32) -> Vec<[i32; 7]> {
    let (start, end) = month_days(year, month);
    let mut weeks = Vec::new();
    let mut week = week_of(start, first);
    while week[0] < end {
        weeks.push(week);
        week = week_of(week[0] + 7, first);
    }
    weeks
}

/// "09:00" of minutes after midnight.
pub fn time_of_day(minutes: i64) -> String {
    format!("{:02}:{:02}", minutes / 60, minutes % 60)
}

pub fn minutes_of(time: &str) -> Option<i64> {
    let (hours, minutes) = time.split_once(':')?;
    let (hours, minutes): (i64, i64) = (hours.parse().ok()?, minutes.parse().ok()?);
    ((0..24).contains(&hours) && (0..60).contains(&minutes)).then_some(hours * 60 + minutes)
}

impl Clock {
    pub fn new(now: Timestamp, zone: &str) -> Self {
        Self {
            now,
            zone: TimeZone::get(zone).unwrap_or(TimeZone::UTC),
        }
    }

    pub fn zone_name(&self) -> String {
        self.zone.iana_name().unwrap_or("UTC").to_owned()
    }

    fn here(&self, at: Timestamp) -> ZonedDateTime {
        at.to_zoned_datetime(self.zone.clone())
    }

    pub fn today(&self) -> i32 {
        self.day_at(self.now)
    }

    fn day_at(&self, at: Timestamp) -> i32 {
        day_number(self.here(at).date())
    }

    pub fn day_of(&self, iso: &str) -> Option<i32> {
        parse(iso).map(|at| self.day_at(at))
    }

    /// How far the clocks here are from UTC now.
    pub fn offset_minutes(&self) -> i32 {
        self.here(self.now).offset().seconds() / 60
    }

    /// Whole days from today to a date.
    pub fn days_from(&self, iso: &str) -> Option<i32> {
        self.day_of(iso).map(|day| day - self.today())
    }

    pub fn due_state(&self, due_at: Option<&str>, completed: bool) -> Option<DueState> {
        let due = parse(due_at?)?;
        if completed {
            return Some(DueState::Done);
        }
        let left = due.as_millisecond() - self.now.as_millisecond();
        Some(if left < 0 {
            DueState::Overdue
        } else if left <= 86_400_000 {
            DueState::Soon
        } else {
            DueState::Later
        })
    }

    /// "Today", "Tomorrow", "Friday" within a week, or "Dec 18".
    pub fn day_text(&self, iso: &str) -> String {
        let Some(day) = self.day_of(iso) else {
            return String::new();
        };
        let date = date_of(day);
        match day - self.today() {
            0 => "Today".to_owned(),
            1 => "Tomorrow".to_owned(),
            -1 => "Yesterday".to_owned(),
            2..=6 => WEEKDAYS[weekday(day) as usize].to_owned(),
            _ if date.year() == date_of(self.today()).year() => short_day_text(day),
            _ => full_day_text(date),
        }
    }

    pub fn time_text(&self, iso: &str) -> String {
        parse(iso).map_or(String::new(), |at| {
            let here = self.here(at);
            format!("{:02}:{:02}", here.hour(), here.minute())
        })
    }

    /// "Tomorrow 17:00", for where there is room.
    pub fn due_text(&self, iso: &str) -> String {
        format!("{} {}", self.day_text(iso), self.time_text(iso))
    }

    /// What a card's date chip says: the span when it has a start too.
    pub fn dates_text(&self, start_at: Option<&str>, due_at: Option<&str>) -> Option<String> {
        match (start_at, due_at) {
            (Some(start), Some(due)) => Some(format!(
                "{} to {}",
                self.day_text(start),
                self.day_text(due)
            )),
            (None, Some(due)) => Some(self.day_text(due)),
            (Some(start), None) => Some(format!("Starts {}", self.day_text(start))),
            (None, None) => None,
        }
    }

    /// For a date and a time field: "2026-12-24" and "17:00".
    pub fn to_fields(&self, iso: &str) -> (String, String) {
        parse(iso).map_or((String::new(), String::new()), |at| {
            (self.here(at).date().to_string(), self.time_text(iso))
        })
    }

    /// Back from the two fields, or none when they are not a date.
    pub fn from_fields(&self, date: &str, time: &str) -> Option<String> {
        if date.len() != 10 {
            return None;
        }
        let date: Date = date.parse().ok()?;
        Some(self.at(date, minutes_of(time).unwrap_or(0)))
    }

    fn at(&self, date: Date, minutes: i64) -> String {
        let time = date.at((minutes / 60) as i8, (minutes % 60) as i8, 0, 0);
        time.to_zoned_datetime(self.zone.clone())
            .map_or(String::new(), |zoned| iso(zoned.timestamp()))
    }

    /// A time on another day, at the hour it had, or at `hour`.
    pub fn on_day(&self, day: i32, time: Option<&str>, hour: i64) -> String {
        let minutes = time.and_then(parse).map_or(hour * 60, |at| {
            let here = self.here(at);
            i64::from(here.hour()) * 60 + i64::from(here.minute())
        });
        self.at(date_of(day), minutes)
    }

    /// "just now", "5m ago" up to a day, and the day after that.
    pub fn ago(&self, iso: &str) -> String {
        let Some(at) = parse(iso) else {
            return String::new();
        };
        let minutes = (self.now.as_millisecond() - at.as_millisecond()) / 60_000;
        match minutes {
            i64::MIN..1 => "just now".to_owned(),
            1..60 => format!("{minutes}m ago"),
            60..1440 => format!("{}h ago", minutes / 60),
            _ => self.due_text(iso),
        }
    }
}

/// The weekday a week starts on for most of the world.
pub const MONDAY: i32 = Weekday::Monday.to_sunday_zero_offset() as i32;
