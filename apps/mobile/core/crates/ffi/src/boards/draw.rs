//! From what the server sent to what the screens show.

use super::calendar::{
    LaneBy, TimelineScale, bars_that_fit, cards_in, dated, lanes_of, range_of, rows_of_week,
    span_of, ticks_of,
};
use super::logic::{
    self, BACKGROUNDS, BoardFilter, COLORS, SEARCH_HINTS, WorkEntry, avatar, field_text, in_order,
    label_name,
};
use super::model::{
    Access, Activity, Assigned, Attachment, Button, Card, Checklist, Comment, Content, Detail,
    Field, Hit, Label, List, Person, Relation, Repeat, Summary, Template,
};
use super::rules::SORTS;
use super::store::OpenDetail;
use super::time::{Clock, MONDAY, date_of, long_day_text, month_weeks, short_day_text, weekday};
use super::view::*;
use super::{activity, markdown};

/// How many bars a day of the calendar has room for.
const CALENDAR_ROOM: usize = 3;

pub(crate) const REACTIONS: [(&str, &str, &str); 8] = [
    ("thumbs-up", "\u{1f44d}", "Thumbs up"),
    ("thumbs-down", "\u{1f44e}", "Thumbs down"),
    ("heart", "\u{2764}\u{fe0f}", "Heart"),
    ("party", "\u{1f389}", "Party"),
    ("laugh", "\u{1f604}", "Laugh"),
    ("confused", "\u{1f615}", "Confused"),
    ("eyes", "\u{1f440}", "Eyes"),
    ("rocket", "\u{1f680}", "Rocket"),
];

const REMINDERS: [(i64, &str); 7] = [
    (0, "When it is due"),
    (10, "10 minutes before"),
    (60, "1 hour before"),
    (120, "2 hours before"),
    (1440, "1 day before"),
    (2880, "2 days before"),
    (10_080, "1 week before"),
];

const REPEATS: [(&str, &str, &str); 5] = [
    ("day", "Every day", "days"),
    ("weekday", "Every weekday", ""),
    ("week", "Every week", "weeks"),
    ("month", "Every month", "months"),
    ("year", "Every year", "years"),
];

const FIELD_KINDS: [(&str, &str); 5] = [
    ("text", "Text"),
    ("number", "Number"),
    ("select", "Choice"),
    ("date", "Date"),
    ("checkbox", "Checkbox"),
];

pub(crate) fn choice(value: impl ToString, label: &str) -> ChoiceView {
    ChoiceView {
        value: value.to_string(),
        label: label.to_owned(),
        color: None,
        group: String::new(),
    }
}

pub(crate) fn plural(count: u32, one: &str) -> String {
    format!("{count} {one}{}", if count == 1 { "" } else { "s" })
}

/// The lists of things to pick from, which never change.
pub(crate) fn fixed(screen: &mut BoardsScreen) {
    let painted = |(name, label): &(&str, &str)| ChoiceView {
        color: Some((*name).to_owned()),
        ..choice(name, label)
    };
    screen.colors = COLORS.iter().map(painted).collect();
    screen.backgrounds = BACKGROUNDS.iter().map(painted).collect();
    screen.reactions = REACTIONS
        .iter()
        .map(|(name, emoji, label)| ReactionView {
            name: (*name).to_owned(),
            emoji: (*emoji).to_owned(),
            label: (*label).to_owned(),
            count: 0,
            mine: false,
        })
        .collect();
    screen.reminders = REMINDERS
        .iter()
        .map(|(at, label)| choice(at, label))
        .collect();
    screen.repeats = REPEATS
        .iter()
        .map(|(unit, label, _)| choice(unit, label))
        .collect();
    screen.field_kinds = FIELD_KINDS
        .iter()
        .map(|(kind, label)| choice(kind, label))
        .collect();
    screen.list_sorts = SORTS
        .iter()
        .map(|(value, label, _)| choice(value, label))
        .collect();
}

pub(crate) fn can_write(board: &Summary) -> bool {
    board.access >= Access::Write && board.closed_at.is_none()
}

pub(crate) fn can_manage(board: &Summary) -> bool {
    board.access == Access::Manage
}

pub(crate) fn chip(id: i64, name: &str) -> PersonChip {
    let (initials, color) = avatar(id, name);
    PersonChip {
        id,
        name: name.to_owned(),
        initials,
        color: color.to_owned(),
    }
}

fn label_view(label: &Label) -> LabelView {
    LabelView {
        id: label.id,
        name: label_name(label).to_owned(),
        own_name: label.name.clone(),
        color: label.color.clone(),
    }
}

pub(crate) fn file_key(attachment_id: i64) -> String {
    format!("file-{attachment_id}")
}

pub(crate) fn background_key(board: &Summary) -> Option<String> {
    board
        .background_file_id
        .map(|file| format!("background-{}-{file}", board.id))
}

// ---- Home, my work and search

pub(crate) fn board_tile(board: &Summary) -> BoardTileView {
    let only_name = board.access == Access::Name;
    BoardTileView {
        id: board.id,
        name: board.name.clone(),
        team: board.team_name.clone(),
        background: board.background.clone(),
        picture: background_key(board),
        detail: match board.open_cards {
            Some(cards) if !only_name => plural(cards, "card"),
            _ => "Private".to_owned(),
        },
        private: board.visibility == "private",
        starred: board.starred,
        template: board.is_template,
        only_name,
        can_manage: can_manage(board),
    }
}

/// The boards as a person looks for them: the starred ones, the last opened, then team by team.
pub(crate) fn home(boards: &[Summary]) -> Vec<BoardSectionView> {
    let section = |title: &str, boards: Vec<&Summary>| BoardSectionView {
        title: title.to_owned(),
        movable: boards.len() > 1,
        boards: boards.into_iter().map(board_tile).collect(),
    };
    let plain = || boards.iter().filter(|board| !board.is_template);
    let mut sections = vec![section("Starred", plain().filter(|b| b.starred).collect())];
    if boards.len() > 6 {
        let mut recent: Vec<&Summary> = plain().filter(|b| b.last_opened_at.is_some()).collect();
        recent.sort_by(|a, b| b.last_opened_at.cmp(&a.last_opened_at));
        recent.truncate(4);
        sections.push(BoardSectionView {
            movable: false,
            ..section("Opened last", recent)
        });
    }
    let mut teams: Vec<(i64, &str)> = Vec::new();
    for board in plain() {
        if !teams.iter().any(|(id, _)| *id == board.team_id) {
            teams.push((board.team_id, &board.team_name));
        }
    }
    teams.sort_by_key(|(_, name)| name.to_lowercase());
    for (id, name) in teams {
        sections.push(section(name, plain().filter(|b| b.team_id == id).collect()));
    }
    let templates = boards.iter().filter(|board| board.is_template).collect();
    sections.push(section("Templates", templates));
    sections.retain(|section| !section.boards.is_empty());
    sections
}

/// Puts boards in another order. Those that are not named keep their places.
pub(crate) fn arrange(boards: &mut [Summary], wanted: &[i64]) {
    let all: Vec<i64> = boards.iter().map(|board| board.id).collect();
    let order = super::logic::arranged(&all, wanted);
    boards.sort_by_key(|board| order.iter().position(|id| *id == board.id));
}

pub(crate) fn template(template: &Template) -> BoardTemplateView {
    BoardTemplateView {
        key: template.key.clone(),
        name: template.name.clone(),
        about: template.about.clone(),
        background: template.background.clone(),
    }
}

fn due_chip(due_at: Option<&str>, completed: bool, clock: &Clock) -> Option<DueChip> {
    let state = clock.due_state(due_at, completed)?;
    Some(DueChip {
        text: clock.day_text(due_at?),
        tone: state.into(),
    })
}

pub(crate) fn hit(hit: &Hit, clock: &Clock) -> CardRowView {
    let done = hit.card.completed_at.is_some();
    CardRowView {
        card_id: hit.card.id,
        board_id: hit.card.board_id,
        item_id: None,
        title: hit.card.title.clone(),
        detail: format!("{}, {}", hit.board_name, hit.list_name),
        background: hit.background.clone(),
        done,
        due: due_chip(hit.card.due_at.as_deref(), done, clock),
    }
}

pub(crate) fn work(work: &Assigned, clock: &Clock) -> Vec<WorkGroupView> {
    logic::work_groups(work, clock)
        .into_iter()
        .map(|group| WorkGroupView {
            label: group.label.to_owned(),
            late: group.key == "overdue",
            rows: group
                .entries
                .iter()
                .map(|entry| match entry {
                    WorkEntry::Card(at) => hit(&work.cards[*at], clock),
                    WorkEntry::Item(at) => {
                        let item = &work.items[*at];
                        CardRowView {
                            card_id: item.card_id,
                            board_id: item.board_id,
                            item_id: Some(item.id),
                            title: item.text.clone(),
                            detail: format!("{}, on {}", item.board_name, item.card_title),
                            background: item.background.clone(),
                            done: false,
                            due: due_chip(item.due_at.as_deref(), false, clock),
                        }
                    }
                })
                .collect(),
        })
        .collect()
}

pub(crate) fn search_hints(query: &str) -> Vec<SearchHintView> {
    SEARCH_HINTS
        .iter()
        .map(|(insert, label)| SearchHintView {
            insert: (*insert).to_owned(),
            label: (*label).to_owned(),
            on: logic::has_operator(query, insert),
        })
        .collect()
}

// ---- A board

/// What the drawing of cards needs to know beside the cards.
pub(crate) struct Ink<'a> {
    pub content: &'a Content,
    pub clock: &'a Clock,
    labels: Vec<&'a Label>,
    fields: Vec<&'a Field>,
}

impl<'a> Ink<'a> {
    pub fn new(content: &'a Content, clock: &'a Clock) -> Self {
        Self {
            content,
            clock,
            labels: in_order(&content.labels),
            fields: in_order(&content.fields),
        }
    }

    fn labels_of(&self, card: &Card) -> Vec<LabelView> {
        self.labels
            .iter()
            .filter(|label| card.label_ids.contains(&label.id))
            .map(|label| label_view(label))
            .collect()
    }

    fn person(&self, id: i64) -> Option<PersonChip> {
        let person = self.content.people.iter().find(|p| p.user_id == id)?;
        Some(chip(id, &person.display_name))
    }

    fn bar_color(&self, card: &Card) -> Option<String> {
        self.labels
            .iter()
            .find(|label| card.label_ids.contains(&label.id))
            .map(|label| label.color.clone())
    }

    fn is_late(&self, card: &Card) -> bool {
        let state = self
            .clock
            .due_state(card.due_at.as_deref(), card.completed_at.is_some());
        state.map(DueTone::from) == Some(DueTone::Overdue)
    }

    pub fn tile(&self, card: &Card) -> CardTileView {
        let done = card.completed_at.is_some();
        let due = self
            .clock
            .dates_text(card.start_at.as_deref(), card.due_at.as_deref())
            .map(|text| DueChip {
                text,
                tone: self
                    .clock
                    .due_state(card.due_at.as_deref(), done)
                    .map_or(DueTone::Plain, DueTone::from),
            });
        let labels = self.labels_of(card);
        let people: Vec<PersonChip> = card
            .member_ids
            .iter()
            .filter_map(|id| self.person(*id))
            .collect();
        let fields: Vec<String> = self
            .fields
            .iter()
            .filter(|field| field.on_card)
            .filter_map(|field| {
                let value = card
                    .fields
                    .iter()
                    .find(|value| value.field_id == field.id)?;
                let text = field_text(field, &value.value)?;
                Some(if field.kind == "checkbox" {
                    field.name.clone()
                } else {
                    format!("{}: {text}", field.name)
                })
            })
            .collect();
        let checklist = (card.checklist_items > 0)
            .then(|| format!("{}/{}", card.checklist_done, card.checklist_items));
        let mut spoken = vec![card.title.clone()];
        if done {
            spoken.push("done".to_owned());
        }
        if let Some(due) = &due {
            let late = due.tone == DueTone::Overdue;
            spoken.push(format!(
                "{}{}",
                if late { "overdue, " } else { "" },
                due.text
            ));
        }
        if !labels.is_empty() {
            let names: Vec<&str> = labels.iter().map(|label| label.name.as_str()).collect();
            spoken.push(format!("labels {}", names.join(", ")));
        }
        if !people.is_empty() {
            let names: Vec<&str> = people.iter().map(|person| person.name.as_str()).collect();
            spoken.push(format!("with {}", names.join(", ")));
        }
        if card.checklist_items > 0 {
            spoken.push(format!(
                "{} of {} items done",
                card.checklist_done, card.checklist_items
            ));
        }
        if card.comments > 0 {
            spoken.push(plural(card.comments, "comment"));
        }
        CardTileView {
            id: card.id,
            number: card.number,
            title: card.title.clone(),
            done,
            saving: card.id < 0,
            template: card.is_template,
            cover_color: card.cover_color.clone(),
            picture: card.cover_file_id.map(file_key),
            labels,
            due,
            described: card.has_description,
            comments: card.comments,
            files: card.attachments,
            sending: None,
            votes: card.votes,
            checklist,
            checklist_done: card.checklist_items > 0 && card.checklist_done == card.checklist_items,
            fields,
            people,
            spoken: spoken.join(", "),
        }
    }

    fn list(&self, list: &List, shown: &[&Card]) -> BoardListView {
        let all = self
            .content
            .cards
            .iter()
            .filter(|card| card.list_id == list.id && !card.is_template)
            .count() as u32;
        BoardListView {
            id: list.id,
            name: list.name.clone(),
            color: list.color.clone(),
            count: match list.wip_limit {
                Some(limit) => format!("{all}/{limit}"),
                None => all.to_string(),
            },
            over_limit: list.wip_limit.is_some_and(|limit| all > limit),
            wip_limit: list.wip_limit,
            cards: cards_in(shown, list.id)
                .into_iter()
                .map(|card| self.tile(card))
                .collect(),
            saving: list.id < 0,
        }
    }

    pub fn lists(&self, shown: &[&Card]) -> Vec<BoardListView> {
        in_order(&self.content.lists)
            .into_iter()
            .filter(|list| list.archived_at.is_none())
            .map(|list| self.list(list, shown))
            .collect()
    }

    pub fn table(&self, shown: &[&Card], sort: &str, down: bool) -> BoardTableView {
        let mut sorts = vec![
            choice("board", "As on the board"),
            choice("title", "Title"),
            choice("list", "List"),
            choice("due", "Due date"),
            choice("start", "Start date"),
            choice("labels", "Labels"),
            choice("people", "People"),
            choice("progress", "Progress"),
            choice("updated", "Last change"),
            choice("number", "Number"),
        ];
        sorts.extend(
            self.fields
                .iter()
                .map(|field| choice(format!("field:{}", field.id), &field.name)),
        );
        let rows = logic::sort_cards(self.content, shown.iter().copied(), sort, down);
        BoardTableView {
            rows: rows
                .into_iter()
                .map(|card| {
                    let list = self.content.lists.iter().find(|l| l.id == card.list_id);
                    TableRowView {
                        card: self.tile(card),
                        list: list.map_or(String::new(), |list| list.name.clone()),
                        list_color: list.and_then(|list| list.color.clone()),
                    }
                })
                .collect(),
            sort: sort.to_owned(),
            down,
            sorts,
        }
    }

    pub fn calendar(&self, shown: &[&Card], month: i32, picked: i32) -> BoardCalendarView {
        let date = date_of(month);
        let all = dated(shown, self.clock);
        let today = self.clock.today();
        let weeks = month_weeks(date.year(), date.month(), MONDAY)
            .into_iter()
            .map(|week| {
                let bars = rows_of_week(&all, week[0]);
                let fit = bars_that_fit(&bars, CALENDAR_ROOM);
                let on = |bars: &[super::calendar::WeekBar], at: i32| {
                    let count = bars.iter().filter(|bar| bar.from <= at && bar.to >= at);
                    count.count() as u32
                };
                CalendarWeekView {
                    days: (0..7)
                        .map(|at| {
                            let day = week[at as usize];
                            let here = date_of(day);
                            let cards = on(&bars, at);
                            CalendarDayView {
                                day,
                                number: here.day().to_string(),
                                spoken: if cards == 0 {
                                    long_day_text(day)
                                } else {
                                    format!("{}, {}", long_day_text(day), plural(cards, "card"))
                                },
                                in_month: here.month() == date.month(),
                                today: day == today,
                                picked: day == picked,
                                hidden: cards - on(&fit, at),
                            }
                        })
                        .collect(),
                    bars: fit
                        .iter()
                        .filter_map(|bar| {
                            let card = shown.iter().find(|card| card.id == bar.id)?;
                            Some(CalendarBarView {
                                card_id: card.id,
                                title: card.title.clone(),
                                color: self.bar_color(card),
                                late: self.is_late(card),
                                done: card.completed_at.is_some(),
                                row: bar.row as u32,
                                from: bar.from as u32,
                                to: bar.to as u32,
                                starts: bar.starts,
                                ends: bar.ends,
                            })
                        })
                        .collect(),
                }
            })
            .collect();
        BoardCalendarView {
            title: super::time::month_text(month),
            weeks,
            picked,
            picked_title: long_day_text(picked),
            picked_cards: all
                .iter()
                .filter(|(_, span)| span.from <= picked && span.to >= picked)
                .map(|(card, _)| self.tile(card))
                .collect(),
            undated: shown
                .iter()
                .filter(|card| span_of(card, self.clock).is_none())
                .filter(|card| card.completed_at.is_none() && !card.is_template)
                .map(|card| self.tile(card))
                .collect(),
        }
    }

    pub fn timeline(&self, shown: &[&Card], by: LaneBy, scale: TimelineScale) -> BoardTimelineView {
        let range = range_of(shown, self.clock);
        let room = match scale {
            TimelineScale::Days => 3,
            TimelineScale::Weeks => 12,
            TimelineScale::Months => 40,
        };
        // A bar too short for its title has it written beside it.
        let beside = |_: &Card, span: super::calendar::Span| (room - (span.to - span.from)).max(0);
        let lanes = lanes_of(self.content, shown, by, beside, self.clock);
        let (months, ticks) = ticks_of(range, scale);
        let at = |day: i32| (day - range.from).max(0) as u32;
        let undated = shown
            .iter()
            .filter(|card| span_of(card, self.clock).is_none())
            .count() as u32;
        BoardTimelineView {
            days: (range.to - range.from + 1) as u32,
            today: at(self.clock.today()),
            first_weekday: weekday(range.from) as u32,
            by,
            scale,
            months: months
                .into_iter()
                .map(|tick| TimelineTickView {
                    at: at(tick.day),
                    days: tick.days as u32,
                    label: tick.label,
                })
                .collect(),
            ticks: ticks
                .into_iter()
                .map(|tick| TimelineTickView {
                    at: at(tick.day),
                    days: 1,
                    label: tick.label,
                })
                .collect(),
            lanes: lanes
                .into_iter()
                .map(|lane| TimelineLaneView {
                    id: lane.id,
                    name: lane.name,
                    color: lane.color,
                    rows: lane.rows as u32,
                    bars: lane
                        .bars
                        .iter()
                        .filter(|bar| bar.to >= range.from && bar.from <= range.to)
                        .filter_map(|bar| {
                            let card = shown.iter().find(|card| card.id == bar.id)?;
                            let from = bar.from.max(range.from);
                            let days = (bar.to.min(range.to) - from + 1) as u32;
                            let dates = if bar.from == bar.to {
                                short_day_text(bar.to)
                            } else {
                                format!(
                                    "{} to {}",
                                    short_day_text(bar.from),
                                    short_day_text(bar.to)
                                )
                            };
                            Some(TimelineBarView {
                                card_id: card.id,
                                title: card.title.clone(),
                                spoken: format!("{}, {dates}", card.title),
                                color: self.bar_color(card),
                                late: self.is_late(card),
                                done: card.completed_at.is_some(),
                                from: from - range.from,
                                days,
                                row: bar.row as u32,
                            })
                        })
                        .collect(),
                })
                .collect(),
            undated_label: (undated > 0).then(|| plural(undated, "card") + " without a date"),
        }
    }

    pub fn dashboard(&self, shown: &[&Card]) -> BoardDashboardView {
        let stats = logic::board_stats(self.content, shown, self.clock);
        let rows = |rows: Vec<logic::StatRow>| {
            rows.into_iter()
                .map(|row| StatRowView {
                    name: row.name,
                    color: row.color,
                    open: row.open,
                    done: row.done,
                    overdue: row.overdue,
                })
                .collect()
        };
        let percent = (stats.done * 100).checked_div(stats.total).unwrap_or(0);
        let last = stats.weeks.len().saturating_sub(1);
        BoardDashboardView {
            open: stats.open,
            open_detail: format!("{} without a due date", stats.no_date),
            overdue: stats.overdue,
            soon: stats.this_week,
            done: stats.done,
            done_detail: format!("{percent}% of {}", plural(stats.total, "card")),
            lists: rows(stats.lists),
            people: rows(stats.people),
            labels: rows(stats.labels),
            weeks: stats
                .weeks
                .iter()
                .enumerate()
                .map(|(at, week)| WeekStatView {
                    label: if at == last {
                        "Now".to_owned()
                    } else {
                        short_day_text(week.from)
                    },
                    done: week.done,
                })
                .collect(),
        }
    }

    pub fn field(&self, field: &Field) -> BoardFieldView {
        let kind = FIELD_KINDS.iter().find(|(kind, _)| *kind == field.kind);
        BoardFieldView {
            id: field.id,
            name: field.name.clone(),
            kind: field.kind.clone(),
            kind_label: kind.map_or("Text", |(_, label)| label).to_owned(),
            options: field
                .options
                .iter()
                .map(|option| ChoiceView {
                    color: option.color.clone(),
                    ..choice(&option.id, &option.name)
                })
                .collect(),
            on_card: field.on_card,
        }
    }

    pub fn fields(&self) -> Vec<BoardFieldView> {
        self.fields.iter().map(|field| self.field(field)).collect()
    }

    pub fn label_views(&self) -> Vec<LabelView> {
        self.labels.iter().map(|label| label_view(label)).collect()
    }
}

/// The cards a filter leaves. Templates are always there: they are no work, but have to be found.
pub(crate) fn shown<'a>(
    content: &'a Content,
    filter: &BoardFilter,
    clock: &Clock,
) -> Vec<&'a Card> {
    content
        .cards
        .iter()
        .filter(|card| logic::matches(card, filter, clock))
        .collect()
}

pub(crate) fn board_person(person: &Person) -> BoardPersonView {
    let role = match (person.board_role.as_deref(), person.team_role.as_str()) {
        (Some("admin"), _) => "Manages the board",
        (Some("viewer"), _) => "Can look",
        (Some(_), _) => "On the board",
        (None, "owner") => "Owner of the team",
        (None, "admin") => "Admin of the team",
        (None, "viewer") => "Viewer of the team",
        _ => "In the team",
    };
    BoardPersonView {
        person: chip(person.user_id, &person.display_name),
        role: role.to_owned(),
        board_role: person.board_role.clone(),
    }
}

pub(crate) fn buttons(buttons: &[Button], on_card: bool) -> Vec<BoardButtonView> {
    let trigger = if on_card {
        "card-button"
    } else {
        "board-button"
    };
    buttons
        .iter()
        .filter(|button| button.trigger == trigger)
        .map(|button| BoardButtonView {
            id: button.id,
            name: button.name.clone(),
            color: button.color.clone(),
        })
        .collect()
}

pub(crate) fn history(entries: &[Activity], here: bool, clock: &Clock) -> Vec<BoardActivityView> {
    entries
        .iter()
        .map(|entry| {
            let (initials, color) = activity::actor_avatar(entry);
            BoardActivityView {
                id: entry.id,
                actor: PersonChip {
                    id: entry.actor_id.unwrap_or(0),
                    name: activity::actor(entry),
                    initials,
                    color: color.to_owned(),
                },
                text: activity::text(entry, here),
                when: clock.ago(&entry.at),
                card_id: entry.card_id,
            }
        })
        .collect()
}

// ---- A card

fn size_text(bytes: i64) -> String {
    let bytes = bytes as f64;
    if bytes < 1000.0 {
        format!("{bytes} bytes")
    } else if bytes < 1_000_000.0 {
        format!("{:.0} KB", bytes / 1000.0)
    } else {
        format!("{:.1} MB", bytes / 1_000_000.0)
    }
}

fn host_of(url: &str) -> &str {
    let rest = url.split_once("://").map_or(url, |(_, rest)| rest);
    rest.split(['/', '?', '#']).next().unwrap_or(rest)
}

fn attachment(file: &Attachment, card: &Card, clock: &Clock) -> AttachmentView {
    let by = file.created_by_name.as_deref().unwrap_or("Someone");
    let what = match &file.url {
        Some(url) => host_of(url).to_owned(),
        None => size_text(file.size),
    };
    AttachmentView {
        id: file.id,
        name: file.name.clone(),
        detail: format!("{what}, {by}, {}", clock.ago(&file.created_at)),
        url: file.url.clone(),
        picture: (file.url.is_none() && file.preview_width.is_some()).then(|| file_key(file.id)),
        is_cover: card.cover_file_id == Some(file.id),
    }
}

fn relation(relation: &Relation) -> RelationView {
    let kind = match relation.kind.as_str() {
        "blocks" => "Blocks",
        "blocked-by" => "Is blocked by",
        _ => "Goes with",
    };
    RelationView {
        card_id: relation.card_id,
        board_id: relation.board_id,
        kind: kind.to_owned(),
        title: relation.title.clone(),
        detail: format!("{}, {}", relation.board_name, relation.list_name),
        done: relation.completed_at.is_some(),
    }
}

impl Ink<'_> {
    fn checklist(&self, list: &Checklist) -> ChecklistView {
        let done = list
            .items
            .iter()
            .filter(|i| i.completed_at.is_some())
            .count();
        ChecklistView {
            id: list.id,
            name: list.name.clone(),
            progress: format!("{done} of {}", list.items.len()),
            percent: (done * 100).checked_div(list.items.len()).unwrap_or(0) as u32,
            items: in_order(&list.items)
                .into_iter()
                .map(|item| {
                    let done = item.completed_at.is_some();
                    let (due_date, due_time) = item
                        .due_at
                        .as_deref()
                        .map(|at| self.clock.to_fields(at))
                        .unwrap_or_default();
                    CheckItemView {
                        id: item.id,
                        text: item.text.clone(),
                        done,
                        person: item.assignee_id.and_then(|id| self.person(id)),
                        due: due_chip(item.due_at.as_deref(), done, self.clock),
                        due_date,
                        due_time,
                        saving: item.id < 0,
                    }
                })
                .collect(),
        }
    }

    fn comment(&self, comment: &Comment, me: i64) -> CommentView {
        let mut when = self.clock.ago(&comment.created_at);
        match comment.via.as_deref() {
            Some("rule") => when += ", by a rule",
            Some("import") => when += ", from a file",
            _ => {}
        }
        if comment.edited_at.is_some() {
            when += ", edited";
        }
        let name = comment.author_name.as_deref().unwrap_or("Deleted account");
        let mine = comment.author_id == Some(me) && comment.via.is_none();
        let writable = can_write(&self.content.board);
        CommentView {
            id: comment.id,
            author: chip(comment.author_id.unwrap_or(0), name),
            when,
            blocks: markdown::blocks(&logic::mentions_to_markdown(&comment.text)),
            text: logic::decode_mentions(&comment.text),
            reactions: REACTIONS
                .iter()
                .filter_map(|(name, emoji, label)| {
                    let given = comment.reactions.iter().find(|r| r.name == *name)?;
                    (!given.user_ids.is_empty()).then(|| ReactionView {
                        name: (*name).to_owned(),
                        emoji: (*emoji).to_owned(),
                        label: (*label).to_owned(),
                        count: given.user_ids.len() as u32,
                        mine: given.user_ids.contains(&me),
                    })
                })
                .collect(),
            can_edit: mine && writable,
            can_delete: (mine && writable)
                || (can_manage(&self.content.board) && self.content.board.closed_at.is_none()),
            saving: comment.id < 0,
        }
    }

    /// Fills in the open card from what was read of it.
    pub fn card(&self, open: &OpenDetail, me: i64, view: &mut CardView) {
        let OpenDetail {
            detail,
            comments,
            total_comments,
        } = open;
        let card = &detail.card;
        let list = self.content.lists.iter().find(|l| l.id == card.list_id);
        let mut about = format!("#{}", card.number);
        if let Some(list) = list {
            about += &format!(" in {}", list.name);
        }
        if let Some(name) = &detail.created_by_name {
            about += &format!(", made by {name}");
        }
        view.tile = Some(self.tile(card));
        view.about = about;
        view.board_id = card.board_id;
        view.list_id = card.list_id;
        view.archived = card.archived_at.is_some();
        view.can_write = can_write(&self.content.board);
        view.description = detail.description.clone().unwrap_or_default();
        view.blocks = markdown::blocks(&view.description);
        view.dates = dates(detail, self.clock);
        view.location = card.location.clone().unwrap_or_default();
        view.fields = self
            .fields
            .iter()
            .map(|field| {
                let value = card.fields.iter().find(|value| value.field_id == field.id);
                CardFieldView {
                    field: self.field(field),
                    value: value.map_or(String::new(), |value| value.value.clone()),
                    shown: value.and_then(|value| field_text(field, &value.value)),
                }
            })
            .collect();
        view.checklists = in_order(&detail.checklists)
            .into_iter()
            .map(|list| self.checklist(list))
            .collect();
        view.attachments = detail
            .attachments
            .iter()
            .map(|file| attachment(file, card, self.clock))
            .collect();
        view.relations = detail.relations.iter().map(relation).collect();
        view.comments = comments.iter().map(|c| self.comment(c, me)).collect();
        view.more_comments = (comments.len() as u32) < *total_comments;
        view.voted = detail.voter_ids.contains(&me);
        view.watching = detail.watching;
        view.on_it = card.member_ids.contains(&me);
        view.buttons = if view.can_write {
            buttons(&self.content.buttons, true)
        } else {
            Vec::new()
        };
    }
}

fn repeat_label(repeat: &Repeat) -> Option<String> {
    let (_, label, many) = REPEATS.iter().find(|(unit, ..)| *unit == repeat.unit)?;
    Some(if repeat.every > 1 && !many.is_empty() {
        format!("Every {} {many}", repeat.every)
    } else {
        (*label).to_owned()
    })
}

fn dates(detail: &Detail, clock: &Clock) -> CardDatesView {
    let card = &detail.card;
    let fields = |iso: &Option<String>| {
        iso.as_deref()
            .map(|iso| clock.to_fields(iso))
            .unwrap_or_default()
    };
    let (due_date, due_time) = fields(&card.due_at);
    CardDatesView {
        start_date: fields(&card.start_at).0,
        due_date,
        due_time,
        remind_minutes: detail.remind_minutes,
        repeat_unit: detail.repeat.as_ref().map(|repeat| repeat.unit.clone()),
        repeat_every: detail
            .repeat
            .as_ref()
            .map_or(1, |repeat| repeat.every.max(1)),
        remind_label: detail.remind_minutes.map(|minutes| {
            REMINDERS.iter().find(|(at, _)| *at == minutes).map_or_else(
                || format!("{} before", super::rules::length_text(minutes)),
                |(_, label)| (*label).to_owned(),
            )
        }),
        repeat_label: detail.repeat.as_ref().and_then(repeat_label),
    }
}
