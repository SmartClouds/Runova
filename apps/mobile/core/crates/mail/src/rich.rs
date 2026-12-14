//! Text with marks, as the phones' own editors hold it, from and to the HTML a letter is sent as.
//!
//! The editors know lines, lists, bold, links and so on. Whatever else a letter has, such as a table
//! another program made, is not turned into something less: reading stops there, and the rest is kept
//! as it was and goes out unchanged below the text.

use crate::html::{Element, Node, escape, parse, write};

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct RichText {
    pub lines: Vec<Line>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct Line {
    pub kind: LineKind,
    pub runs: Vec<Run>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, uniffi::Enum)]
pub enum LineKind {
    #[default]
    Plain,
    Bullet,
    Number,
    Quote,
}

/// Some letters with the same marks.
#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct Run {
    pub text: String,
    pub bold: bool,
    pub italic: bool,
    pub underline: bool,
    pub strike: bool,
    pub link: Option<String>,
}

impl Run {
    fn has_marks_of(&self, other: &Self) -> bool {
        self.bold == other.bold
            && self.italic == other.italic
            && self.underline == other.underline
            && self.strike == other.strike
            && self.link == other.link
    }
}

impl Line {
    fn is_empty(&self) -> bool {
        self.runs.iter().all(|run| run.text.is_empty())
    }
}

impl RichText {
    pub fn words(&self) -> String {
        let lines: Vec<String> = self
            .lines
            .iter()
            .map(|line| line.runs.iter().map(|run| run.text.as_str()).collect())
            .collect();
        lines.join("\n")
    }

    pub fn is_blank(&self) -> bool {
        self.words().trim().is_empty()
    }
}

/// Addresses that open something harmless when they are pressed.
pub fn safe_link(text: &str) -> Option<String> {
    let text = text.trim();
    let lower = text.to_lowercase();
    let is_known = ["https://", "http://", "mailto:"]
        .iter()
        .any(|start| lower.starts_with(start) && lower.len() > start.len());
    (is_known && !text.chars().any(char::is_control)).then(|| text.to_owned())
}

/// The HTML at the start of a letter that can be read as text with marks, and the rest of it.
pub fn split(html: &str) -> (String, String) {
    let nodes = parse(html);
    let (text, rest) = nodes.split_at(readable(&nodes));
    (write(text), write(rest))
}

/// The text at the start of a letter, and the HTML below it that is kept as it is.
pub fn read(html: &str) -> (RichText, String) {
    let nodes = parse(html);
    let (text, rest) = nodes.split_at(readable(&nodes));
    let mut reader = Reader::default();
    reader.all(text, &Run::default(), LineKind::Plain);
    (reader.finish(), write(rest))
}

/// How many of the nodes can be read before one that cannot.
fn readable(nodes: &[Node]) -> usize {
    nodes
        .iter()
        .take_while(|node| can_read(node, false))
        .count()
}

/// Whether nothing would be lost. `in_line` is inside a paragraph, where no other one can be.
fn can_read(node: &Node, in_line: bool) -> bool {
    let Node::Element(element) = node else {
        return true;
    };
    let is_plain = |allowed: &[&str]| {
        element
            .attributes
            .iter()
            .all(|(name, value)| allowed.contains(&name.as_str()) || value.is_empty())
    };
    let children = |in_line: bool| element.children.iter().all(|one| can_read(one, in_line));
    match element.tag.as_str() {
        "br" => true,
        "b" | "strong" | "i" | "em" | "u" | "s" | "strike" | "del" | "span" => {
            is_plain(&[]) && children(true)
        }
        "a" => {
            is_plain(&["href", "target", "rel"])
                && element.attribute("href").and_then(safe_link).is_some()
                && children(true)
        }
        "p" => !in_line && is_plain(&["dir"]) && children(true),
        "div" => !in_line && is_plain(&["dir"]) && children(false),
        "blockquote" => !in_line && is_plain(&[]) && children(false) && !has_list(element),
        "ul" | "ol" => {
            !in_line
                && is_plain(&[])
                && element.children.iter().all(|item| match item {
                    Node::Text(text) => text.trim().is_empty(),
                    Node::Element(item) => {
                        item.tag == "li"
                            && item.attributes.is_empty()
                            && is_one_line(item)
                            && item.children.iter().all(|one| can_read(one, false))
                    }
                })
        }
        _ => false,
    }
}

/// An item with two paragraphs in it, or a list in a list, would become two items.
fn is_one_line(item: &Element) -> bool {
    let is_block = |node: &&Node| {
        node.element()
            .is_some_and(|e| matches!(e.tag.as_str(), "p" | "div" | "ul" | "ol" | "blockquote"))
    };
    let blocks: Vec<&Node> = item.children.iter().filter(is_block).collect();
    match blocks.as_slice() {
        [] => true,
        [only] => {
            only.element().is_some_and(|e| e.tag == "p")
                && item
                    .children
                    .iter()
                    .all(|one| is_block(&one) || one.is_blank())
        }
        _ => false,
    }
}

fn has_list(element: &Element) -> bool {
    element.children.iter().any(|node| {
        node.element()
            .is_some_and(|e| matches!(e.tag.as_str(), "ul" | "ol" | "blockquote") || has_list(e))
    })
}

#[derive(Default)]
struct Reader {
    lines: Vec<Line>,
    current: Option<Line>,
    /// The line before was a paragraph, which keeps a distance from the next one.
    after_paragraph: bool,
}

impl Reader {
    fn end_line(&mut self) {
        if let Some(mut line) = self.current.take() {
            if let Some(last) = line.runs.last_mut() {
                // The space before the end of a line is not shown.
                if last.text.ends_with(' ') {
                    last.text.pop();
                }
            }
            line.runs.retain(|run| !run.text.is_empty());
            self.lines.push(line);
        }
    }

    fn line(&mut self, kind: LineKind) -> &mut Line {
        self.current.get_or_insert_with(|| Line {
            kind,
            runs: Vec::new(),
        })
    }

    fn text(&mut self, text: &str, marks: &Run, kind: LineKind) {
        let mut shown = String::new();
        let mut was_space = match &self.current {
            None => true,
            Some(line) => line.runs.last().is_none_or(|run| run.text.ends_with(' ')),
        };
        for letter in text.chars() {
            // One that does not break is a space too. Only the others run together.
            let is_space = matches!(letter, ' ' | '\n' | '\r' | '\t');
            if !(is_space && was_space) {
                shown.push(if is_space || letter == '\u{a0}' {
                    ' '
                } else {
                    letter
                });
            }
            was_space = is_space;
        }
        if shown.is_empty() {
            return;
        }
        let line = self.line(kind);
        match line.runs.last_mut() {
            Some(last) if last.has_marks_of(marks) => last.text.push_str(&shown),
            _ => line.runs.push(Run {
                text: shown,
                ..marks.clone()
            }),
        }
    }

    fn all(&mut self, nodes: &[Node], marks: &Run, kind: LineKind) {
        for node in nodes {
            self.node(node, marks, kind);
        }
    }

    fn node(&mut self, node: &Node, marks: &Run, kind: LineKind) {
        let element = match node {
            Node::Text(text) => return self.text(text, marks, kind),
            Node::Element(element) => element,
        };
        let mut marks = marks.clone();
        match element.tag.as_str() {
            "br" => {
                self.line(kind);
                self.end_line();
                return;
            }
            "b" | "strong" => marks.bold = true,
            "i" | "em" => marks.italic = true,
            "u" => marks.underline = true,
            "s" | "strike" | "del" => marks.strike = true,
            "a" => marks.link = element.attribute("href").and_then(safe_link),
            "span" => {}
            tag => return self.block(tag, element, &marks, kind),
        }
        self.all(&element.children, &marks, kind);
    }

    fn block(&mut self, tag: &str, element: &Element, marks: &Run, kind: LineKind) {
        self.end_line();
        let before = self.lines.len();
        match tag {
            "ul" | "ol" => {
                let kind = if tag == "ul" {
                    LineKind::Bullet
                } else {
                    LineKind::Number
                };
                for item in element.children.iter().filter_map(Node::element) {
                    let before = self.lines.len();
                    self.after_paragraph = false;
                    self.all(&item.children, marks, kind);
                    self.end_line();
                    if self.lines.len() == before {
                        self.line(kind);
                        self.end_line();
                    }
                }
                self.after_paragraph = false;
            }
            "blockquote" => {
                self.after_paragraph = false;
                self.all(&element.children, marks, LineKind::Quote);
                self.end_line();
                self.after_paragraph = false;
            }
            "p" => {
                let keeps_distance = self.after_paragraph;
                self.all(&element.children, marks, kind);
                self.end_line();
                if self.lines.len() == before {
                    self.line(kind);
                    self.end_line();
                }
                let is_empty = |at: usize| self.lines.get(at).is_none_or(Line::is_empty);
                if keeps_distance && !is_empty(before) && before > 0 && !is_empty(before - 1) {
                    let gap = Line {
                        kind,
                        runs: Vec::new(),
                    };
                    self.lines.insert(before, gap);
                }
                self.after_paragraph = true;
            }
            _ => {
                self.all(&element.children, marks, kind);
                self.end_line();
                self.after_paragraph = false;
            }
        }
    }

    fn finish(mut self) -> RichText {
        self.end_line();
        RichText { lines: self.lines }
    }
}

/// As the HTML other mail programs expect: a line is a `div`, and an empty one holds a break.
pub fn write_html(text: &RichText) -> String {
    let mut out = String::new();
    let mut open: Option<LineKind> = None;
    for line in &text.lines {
        if open != Some(line.kind) {
            out.push_str(closing(open));
            out.push_str(match line.kind {
                LineKind::Plain => "",
                LineKind::Bullet => "<ul>",
                LineKind::Number => "<ol>",
                LineKind::Quote => "<blockquote>",
            });
            open = Some(line.kind);
        }
        let tag = match line.kind {
            LineKind::Bullet | LineKind::Number => "li",
            LineKind::Plain | LineKind::Quote => "div",
        };
        out.push_str(&format!("<{tag}>"));
        if line.is_empty() {
            out.push_str("<br>");
        }
        let mut at_start = true;
        for run in line.runs.iter().filter(|run| !run.text.is_empty()) {
            write_run(run, at_start, &mut out);
            at_start = run.text.ends_with(' ');
        }
        out.push_str(&format!("</{tag}>"));
    }
    out.push_str(closing(open));
    out
}

fn closing(kind: Option<LineKind>) -> &'static str {
    match kind {
        Some(LineKind::Bullet) => "</ul>",
        Some(LineKind::Number) => "</ol>",
        Some(LineKind::Quote) => "</blockquote>",
        Some(LineKind::Plain) | None => "",
    }
}

fn write_run(run: &Run, after_space: bool, out: &mut String) {
    let link = run.link.as_deref().and_then(safe_link);
    let tags = [
        (run.bold, "b"),
        (run.italic, "i"),
        (run.underline, "u"),
        (run.strike, "s"),
    ];
    if let Some(link) = &link {
        out.push_str(&format!("<a href=\"{}\">", escape(link)));
    }
    for (_, tag) in tags.iter().filter(|(is_on, _)| *is_on) {
        out.push_str(&format!("<{tag}>"));
    }
    // HTML shows spaces in a row as one, unless every other one does not break.
    let mut was_space = after_space;
    let mut text = String::with_capacity(run.text.len());
    for letter in run.text.chars() {
        let letter = if letter.is_control() { ' ' } else { letter };
        was_space = if letter == ' ' && was_space {
            text.push('\u{a0}');
            false
        } else {
            text.push(letter);
            letter == ' '
        };
    }
    out.push_str(&escape(&text));
    for (_, tag) in tags.iter().rev().filter(|(is_on, _)| *is_on) {
        out.push_str(&format!("</{tag}>"));
    }
    if link.is_some() {
        out.push_str("</a>");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(text: &str) -> Run {
        Run {
            text: text.to_owned(),
            ..Run::default()
        }
    }

    fn line(kind: LineKind, runs: &[Run]) -> Line {
        Line {
            kind,
            runs: runs.to_vec(),
        }
    }

    fn plain(text: &str) -> Line {
        let runs = if text.is_empty() {
            vec![]
        } else {
            vec![run(text)]
        };
        line(LineKind::Plain, &runs)
    }

    #[test]
    fn marks_come_in_and_go_out() {
        let html = "<div>Hello <b>you <i>two</i></b></div><div><br></div>\
<ul><li>One</li><li><s>Two</s></li></ul><ol><li><u>Three</u></li></ol>\
<blockquote><div>Said</div></blockquote><div><a href=\"https://x.test/?a=1&amp;b=2\">there</a></div>";
        let (text, rest) = read(html);

        assert_eq!(rest, "");
        assert_eq!(
            text.lines,
            [
                line(
                    LineKind::Plain,
                    &[
                        run("Hello "),
                        Run {
                            bold: true,
                            ..run("you ")
                        },
                        Run {
                            bold: true,
                            italic: true,
                            ..run("two")
                        },
                    ],
                ),
                plain(""),
                line(LineKind::Bullet, &[run("One")]),
                line(
                    LineKind::Bullet,
                    &[Run {
                        strike: true,
                        ..run("Two")
                    }]
                ),
                line(
                    LineKind::Number,
                    &[Run {
                        underline: true,
                        ..run("Three")
                    }]
                ),
                line(LineKind::Quote, &[run("Said")]),
                line(
                    LineKind::Plain,
                    &[Run {
                        link: Some("https://x.test/?a=1&b=2".to_owned()),
                        ..run("there")
                    }],
                ),
            ]
        );
        // The same again, after marks that stand next to each other were put together.
        let written = write_html(&text);
        assert_eq!(
            written,
            html.replace("<b>you <i>two</i></b>", "<b>you </b><b><i>two</i></b>")
        );
        assert_eq!(read(&written).0, text);
    }

    #[test]
    fn what_webmail_wrote_keeps_its_distance() {
        let (text, _) = read(
            "<p>Hi Kim,</p><p>one<br>two</p><p></p><p>Sam</p><ul><li><p>a</p></li></ul><p>b</p>",
        );

        assert_eq!(
            text.lines,
            [
                plain("Hi Kim,"),
                plain(""),
                plain("one"),
                plain("two"),
                plain(""),
                plain("Sam"),
                line(LineKind::Bullet, &[run("a")]),
                plain("b"),
            ]
        );
    }

    #[test]
    fn what_an_editor_cannot_hold_stays_as_it_was() {
        for (rest, count) in [
            (
                "<table><tbody><tr><td>1</td></tr></tbody></table><p>after</p>",
                1,
            ),
            ("<div class=\"runova_signature\"><p>Sam</p></div>", 1),
            ("<p>a <img src=\"cid:1\"></p>", 1),
            ("<p style=\"color:red\">red</p>", 1),
            ("<ul><li>a<ul><li>b</li></ul></li></ul>", 1),
            ("<p><a href=\"javascript:alert(1)\">x</a></p>", 1),
            ("<h1>Big</h1>", 1),
        ] {
            let (text, kept) = read(&format!("<p>Hello</p>{rest}"));
            assert_eq!((text.lines.len(), kept.as_str()), (count, rest));
        }
    }

    #[test]
    fn spaces_are_what_they_look_like() {
        let (text, _) = read("<p>  a\n   b&nbsp; c </p>");
        assert_eq!(text.lines, [plain("a b  c")]);

        let typed = RichText {
            lines: vec![plain("  a   b")],
        };
        assert_eq!(write_html(&typed), "<div>&nbsp; a &nbsp; b</div>");
        assert_eq!(read(&write_html(&typed)).0, typed);
    }

    #[test]
    fn hostile_text_and_links_are_only_text() {
        let typed = RichText {
            lines: vec![line(
                LineKind::Plain,
                &[
                    run("<script>\0"),
                    Run {
                        link: Some("javascript:x".to_owned()),
                        ..run("a")
                    },
                    Run {
                        link: Some("https://x\"y".to_owned()),
                        ..run("b")
                    },
                ],
            )],
        };

        assert_eq!(
            write_html(&typed),
            "<div>&lt;script&gt; a<a href=\"https://x&quot;y\">b</a></div>"
        );
    }

    #[test]
    fn blank_text_is_blank() {
        assert!(RichText::default().is_blank());
        assert!(read("<p></p><div><br></div>").0.is_blank());
        assert!(!read("<p>a</p>").0.is_blank());
        assert_eq!(read("<p>a</p><div>b</div>").0.words(), "a\nb");
    }
}
