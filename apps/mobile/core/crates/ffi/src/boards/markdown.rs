//! Markdown as a flat run of blocks with styled spans, so both phones draw a card's text alike.
//! HTML in a text is shown as it was typed, a picture is a link to it, and a link that is not http,
//! https or mailto is only its text.

use pulldown_cmark::{Event, Options, Parser, Tag, TagEnd};

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum TextBlockKind {
    Paragraph,
    /// `depth` is its level.
    Heading,
    /// `depth` is how deep it is in other lists, from 1, and `marker` is what stands before it.
    ListItem,
    Quote,
    Code,
    /// A line across.
    Rule,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, uniffi::Record)]
pub struct TextSpan {
    pub text: String,
    pub bold: bool,
    pub italic: bool,
    pub code: bool,
    pub strike: bool,
    pub link: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TextBlock {
    pub kind: TextBlockKind,
    pub depth: u32,
    pub marker: Option<String>,
    pub spans: Vec<TextSpan>,
}

/// More than this is nothing a phone should lay out at once.
const MOST_BLOCKS: usize = 2_000;

fn safe(link: &str) -> bool {
    let lower = link.trim_start().to_lowercase();
    ["https://", "http://", "mailto:"]
        .iter()
        .any(|start| lower.starts_with(start))
}

#[derive(Default)]
struct Writer {
    blocks: Vec<TextBlock>,
    spans: Vec<TextSpan>,
    bold: u32,
    italic: u32,
    strike: u32,
    quote: u32,
    links: Vec<Option<String>>,
    /// The number of the next item in each list that is open, or none for one with dots.
    lists: Vec<Option<u64>>,
    marker: Option<String>,
    heading: Option<u32>,
    code_block: bool,
    /// The rows of the table being read.
    table: Vec<Vec<String>>,
}

/// Between two columns of a table.
const GAP: &str = "  ";

/// A table as text with its columns lined up, for a font where every letter is as wide.
fn lined_up(rows: &[Vec<String>]) -> String {
    let columns = rows.iter().map(Vec::len).max().unwrap_or(0);
    let widths: Vec<usize> = (0..columns)
        .map(|at| {
            let cells = rows.iter().filter_map(|row| row.get(at));
            cells.map(|cell| cell.chars().count()).max().unwrap_or(0)
        })
        .collect();
    let mut lines: Vec<String> = rows
        .iter()
        .map(|row| {
            let cells = row.iter().zip(&widths);
            let padded: Vec<String> = cells
                .map(|(cell, width)| format!("{cell:<width$}"))
                .collect();
            padded.join(GAP).trim_end().to_owned()
        })
        .collect();
    let rule: Vec<String> = widths
        .iter()
        .map(|width| "\u{2500}".repeat(*width))
        .collect();
    lines.insert(1.min(lines.len()), rule.join(GAP));
    lines.join("\n")
}

impl Writer {
    fn push(&mut self, text: &str, code: bool) {
        let span = TextSpan {
            text: String::new(),
            bold: self.bold > 0,
            italic: self.italic > 0,
            strike: self.strike > 0,
            code,
            link: self.links.last().cloned().flatten(),
        };
        if let Some(last) = self.spans.last_mut() {
            let same = TextSpan {
                text: String::new(),
                ..last.clone()
            } == span;
            // Typed HTML stays a span of its own, so this is only for text cut up by the parser.
            if same && !text.starts_with('<') && !last.text.ends_with('>') {
                last.text.push_str(text);
                return;
            }
        }
        self.spans.push(TextSpan {
            text: text.to_owned(),
            ..span
        });
    }

    fn end_block(&mut self) {
        let spans = std::mem::take(&mut self.spans);
        if spans.is_empty() || self.blocks.len() >= MOST_BLOCKS {
            return;
        }
        let depth = self.lists.len() as u32;
        let (kind, depth) = if self.code_block {
            (TextBlockKind::Code, 0)
        } else if let Some(level) = self.heading {
            (TextBlockKind::Heading, level)
        } else if depth > 0 {
            (TextBlockKind::ListItem, depth)
        } else if self.quote > 0 {
            (TextBlockKind::Quote, self.quote)
        } else {
            (TextBlockKind::Paragraph, 0)
        };
        self.blocks.push(TextBlock {
            kind,
            depth,
            marker: self.marker.take(),
            spans,
        });
    }

    fn event(&mut self, event: Event<'_>) {
        match event {
            Event::Start(tag) => self.start(tag),
            Event::End(tag) => self.end(tag),
            Event::Text(text) if self.code_block => {
                self.push(text.trim_end_matches('\n'), false);
            }
            Event::Text(text) | Event::Html(text) | Event::InlineHtml(text) => {
                self.push(&text, false);
            }
            Event::Code(text) => self.push(&text, true),
            // A new line in a card is a new line, as people who write in a field expect.
            Event::SoftBreak | Event::HardBreak => self.push("\n", false),
            Event::Rule => {
                self.end_block();
                self.blocks.push(TextBlock {
                    kind: TextBlockKind::Rule,
                    depth: 0,
                    marker: None,
                    spans: Vec::new(),
                });
            }
            Event::TaskListMarker(done) => {
                self.marker = Some(if done { "\u{2713}" } else { "\u{25cb}" }.to_owned());
            }
            _ => {}
        }
    }

    fn start(&mut self, tag: Tag<'_>) {
        match tag {
            Tag::Strong => self.bold += 1,
            Tag::Emphasis => self.italic += 1,
            Tag::Strikethrough => self.strike += 1,
            Tag::Link { dest_url, .. } | Tag::Image { dest_url, .. } => {
                self.links
                    .push(safe(&dest_url).then(|| dest_url.trim().to_owned()));
            }
            Tag::Heading { level, .. } => self.heading = Some(level as u32),
            Tag::BlockQuote(_) => self.quote += 1,
            Tag::Table(_) => self.end_block(),
            Tag::TableHead | Tag::TableRow => self.table.push(Vec::new()),
            Tag::CodeBlock(_) => {
                self.end_block();
                self.code_block = true;
            }
            Tag::List(first) => {
                self.end_block();
                self.lists.push(first);
            }
            Tag::Item => {
                self.marker = Some(match self.lists.last_mut() {
                    Some(Some(number)) => {
                        *number += 1;
                        format!("{}.", *number - 1)
                    }
                    _ => "\u{2022}".to_owned(),
                });
            }
            _ => {}
        }
    }

    fn end(&mut self, tag: TagEnd) {
        match tag {
            TagEnd::Strong => self.bold -= 1,
            TagEnd::Emphasis => self.italic -= 1,
            TagEnd::Strikethrough => self.strike -= 1,
            TagEnd::Link | TagEnd::Image => {
                self.links.pop();
            }
            TagEnd::Heading(_) => {
                self.end_block();
                self.heading = None;
            }
            TagEnd::BlockQuote(_) => {
                self.end_block();
                self.quote -= 1;
            }
            TagEnd::CodeBlock => {
                self.end_block();
                self.code_block = false;
            }
            TagEnd::List(_) => {
                self.end_block();
                self.lists.pop();
            }
            TagEnd::Paragraph | TagEnd::Item | TagEnd::HtmlBlock => {
                self.end_block();
            }
            TagEnd::TableCell => {
                let spans = std::mem::take(&mut self.spans);
                if let Some(row) = self.table.last_mut() {
                    row.push(spans.into_iter().map(|span| span.text).collect());
                }
            }
            TagEnd::Table => {
                let rows = std::mem::take(&mut self.table);
                self.push(&lined_up(&rows), false);
                self.code_block = true;
                self.end_block();
                self.code_block = false;
            }
            _ => {}
        }
    }
}

pub fn blocks(text: &str) -> Vec<TextBlock> {
    read(text, Options::empty())
}

/// For what an AI wrote, which is fond of tables. One comes out as a block of code with its
/// columns lined up.
pub fn blocks_with_tables(text: &str) -> Vec<TextBlock> {
    read(text, Options::ENABLE_TABLES)
}

fn read(text: &str, more: Options) -> Vec<TextBlock> {
    let options = Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS | more;
    let mut writer = Writer::default();
    for event in Parser::new_ext(text, options) {
        writer.event(event);
        if writer.blocks.len() >= MOST_BLOCKS {
            break;
        }
    }
    writer.end_block();
    writer.blocks
}
