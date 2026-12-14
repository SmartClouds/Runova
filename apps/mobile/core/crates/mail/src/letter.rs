//! The document a letter is drawn in, by the same rules as in webmail (`letter.ts`). The server has
//! cleaned the HTML, the web view around it runs nothing, and the policy in here loads no picture
//! from the internet until the reader wants them.

use crate::api::{Attachment, Letter};
use crate::html::{Element, Node, escape, is_blank, parse, words, write};

/// Where the app answers for the pictures a letter brought along. Both web views ask it, and nobody
/// on the internet.
pub const FILES: &str = "runova-mail://file";

/// The letter that an answer written here carries below it.
pub const QUOTE_CLASS: &str = "runova_quote";

const QUOTE_CLASSES: [&str; 5] = [
    QUOTE_CLASS,
    "gmail_quote",
    "gmail_quote_container",
    "yahoo_quoted",
    "moz-cite-prefix",
];
const THUNDERBIRD: &str = "moz-cite-prefix";

/// The colors of the screen around it, for a letter that has none of its own.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Paper {
    pub is_dark: bool,
    /// As CSS writes a color.
    pub ink: String,
    pub link: String,
}

pub struct Drawn {
    pub document: String,
    /// It has colors of its own, so it stays on white paper also in the dark.
    pub is_white: bool,
}

pub fn file_url(account: &str, message: &str, index: i32) -> String {
    format!("{FILES}/{account}/{message}/{index}")
}

/// Undoes `%40` and the like.
fn unescaped(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while let Some(byte) = bytes.get(at) {
        let code = (*byte == b'%')
            .then(|| text.get(at + 1..at + 3))
            .flatten()
            .and_then(|hex| u8::from_str_radix(hex, 16).ok());
        match code {
            Some(code) => {
                out.push(code);
                at += 3;
            }
            None => {
                out.push(*byte);
                at += 1;
            }
        }
    }
    String::from_utf8(out).unwrap_or_else(|_| text.to_owned())
}

fn change_each(nodes: &mut Vec<Node>, change: &mut impl FnMut(&mut Element) -> Change) {
    let mut index = 0;
    while index < nodes.len() {
        if let Some(Node::Element(element)) = nodes.get_mut(index) {
            match change(element) {
                Change::Keep => change_each(&mut element.children, change),
                Change::Remove => {
                    nodes.remove(index);
                    continue;
                }
                Change::Become(other) => *element = other,
            }
        }
        index += 1;
    }
}

enum Change {
    Keep,
    Remove,
    Become(Element),
}

/// Puts the addresses of its files where a letter names them as `cid:`.
fn show_pictures(nodes: &mut Vec<Node>, account: &str, message: &str, files: &[Attachment]) {
    change_each(nodes, &mut |element| {
        for (_, value) in &mut element.attributes {
            if let Some(id) = value.strip_prefix("cid:") {
                let id = unescaped(id);
                if let Some(file) = files.iter().find(|f| f.content_id.as_ref() == Some(&id)) {
                    *value = file_url(account, message, file.index);
                }
            }
        }
        Change::Keep
    });
}

/// Says where a picture from the internet would be, in place of one that looks broken.
fn box_pictures(nodes: &mut Vec<Node>) {
    change_each(nodes, &mut |element| {
        if element.tag != "img" {
            return Change::Keep;
        }
        let source = element.attribute("src").unwrap_or_default();
        if source.starts_with("data:") || source.starts_with(FILES) {
            return Change::Keep;
        }
        let size = |name: &str| -> u32 {
            let digits: String = element
                .attribute(name)
                .unwrap_or_default()
                .chars()
                .take_while(char::is_ascii_digit)
                .collect();
            digits.parse().unwrap_or(0)
        };
        let (width, height) = (size("width"), size("height"));
        let alt = element.attribute("alt").unwrap_or_default();
        let is_counter = (1..3).contains(&width) || (1..3).contains(&height);
        if is_counter || (alt.is_empty() && (width == 0 || height == 0)) {
            return Change::Remove;
        }
        let mut picture = Element::new("span");
        picture.set("class", "runova_picture");
        let mut style = String::new();
        for (name, pixels) in [("width", width), ("height", height)] {
            if pixels > 0 {
                style.push_str(&format!("{name}:{pixels}px;"));
            }
        }
        if !style.is_empty() {
            picture.set("style", &style);
        }
        picture.children.push(Node::Text(alt.to_owned()));
        Change::Become(picture)
    });
}

fn is_quote(element: &Element) -> bool {
    match element.tag.as_str() {
        "div" => QUOTE_CLASSES.iter().any(|class| element.has_class(class)),
        "blockquote" => element.attribute("type") == Some("cite"),
        _ => false,
    }
}

/// Where the quote at the end of a letter begins, as the way down to it.
fn find_quote(nodes: &[Node]) -> Option<Vec<usize>> {
    for (index, node) in nodes.iter().enumerate() {
        let Node::Element(element) = node else {
            continue;
        };
        let after = nodes.get(index + 1..).unwrap_or_default();
        if is_quote(element) {
            // Thunderbird marks the line above the quote, and the quote follows it.
            if element.has_class(THUNDERBIRD) || is_wordless(after) {
                return Some(vec![index]);
            }
        } else if is_wordless(after)
            && let Some(mut path) = find_quote(&element.children)
        {
            path.insert(0, index);
            return Some(path);
        }
    }
    None
}

fn is_wordless(nodes: &[Node]) -> bool {
    words(nodes).trim().is_empty()
}

fn has_words_before(nodes: &[Node], path: &[usize]) -> bool {
    let Some((first, rest)) = path.split_first() else {
        return false;
    };
    !is_wordless(nodes.get(..*first).unwrap_or_default())
        || nodes
            .get(*first)
            .and_then(Node::element)
            .is_some_and(|element| has_words_before(&element.children, rest))
}

fn fold_at(nodes: &mut Vec<Node>, path: &[usize]) {
    match path {
        [last] => {
            let quote: Vec<Node> = nodes.drain(*last..).collect();
            nodes.push(folded(quote));
        }
        [first, rest @ ..] => {
            if let Some(Node::Element(element)) = nodes.get_mut(*first) {
                fold_at(&mut element.children, rest);
            }
        }
        [] => {}
    }
}

fn folded(inside: Vec<Node>) -> Node {
    let mut summary = Element::new("summary");
    summary.set("aria-label", "Show what this answers");
    let dots = "\u{2022}\u{2022}\u{2022}".to_owned();
    summary.children.push(Node::Text(dots));
    let mut details = Element::new("details");
    details.set("class", "earlier");
    details.children.push(Node::Element(summary));
    details.children.extend(inside);
    Node::Element(details)
}

/// Folds away the letter that an answer carries at its end. One that is nothing else stays open.
fn fold_quote(nodes: &mut Vec<Node>) {
    if let Some(path) = find_quote(nodes)
        && has_words_before(nodes, &path)
    {
        fold_at(nodes, &path);
    }
}

/// Plain text with its links.
fn with_links(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(at) = find_link(rest) {
        out.push_str(&escape(&rest[..at]));
        let found = &rest[at..];
        let end = found
            .find(|c: char| c.is_whitespace() || matches!(c, '"' | '<' | '>'))
            .unwrap_or(found.len());
        // The end of a sentence is not the end of its address.
        let link = found[..end].trim_end_matches(['.', ',', ';', ':', '!', '?', ')', ']']);
        let address = if link.to_lowercase().starts_with("www.") {
            format!("https://{link}")
        } else {
            link.to_owned()
        };
        out.push_str(&format!(
            "<a href=\"{}\">{}</a>",
            escape(&address),
            escape(link)
        ));
        rest = &found[link.len()..];
    }
    out.push_str(&escape(rest));
    out
}

/// Where the next address in a text starts, at the beginning of a word.
fn find_link(text: &str) -> Option<usize> {
    let mut before = ' ';
    for (at, letter) in text.char_indices() {
        if !before.is_alphanumeric() && matches!(letter, 'h' | 'H' | 'w' | 'W') {
            let rest = &text[at..];
            let starts = ["https://", "http://", "www."].iter().find(|start| {
                rest.get(..start.len())
                    .is_some_and(|head| head.eq_ignore_ascii_case(start))
            });
            if let Some(start) = starts
                && rest[start.len()..].starts_with(char::is_alphanumeric)
            {
                return Some(at);
            }
        }
        before = letter;
    }
    None
}

/// Plain text, with what it answers folded away.
fn text_to_html(text: &str) -> String {
    let text = text.replace("\r\n", "\n").replace('\r', "\n");
    let lines: Vec<&str> = text.trim_end().split('\n').collect();
    let quoted = lines
        .iter()
        .rev()
        .take_while(|line| line.starts_with('>') || line.trim().is_empty())
        .count();
    let from = lines.len() - quoted;
    let (own, below) = lines.split_at(from);
    let draw = |part: &[&str]| {
        let joined = part.join("\n");
        format!(
            "<div class=\"plain\">{}</div>",
            with_links(joined.trim_end())
        )
    };
    if from > 0 && below.iter().any(|line| line.starts_with('>')) {
        let quote = write(&[folded(Vec::new())]).replace("</details>", &draw(below));
        format!("{}{quote}</details>", draw(own))
    } else {
        draw(&lines)
    }
}

/// Colors of its own mean that a letter counts on white paper.
fn has_colors(html: &str) -> bool {
    let html = html.to_ascii_lowercase();
    let followed_by = |word: &str, signs: &[char]| {
        html.match_indices(word).any(|(at, _)| {
            let before = html[..at].chars().next_back();
            let is_word = before.is_none_or(|c| !c.is_alphanumeric() && c != '-' && c != '_');
            is_word && html[at + word.len()..].trim_start().starts_with(signs)
        })
    };
    followed_by("bgcolor", &['='])
        || followed_by("background", &['=', ':'])
        || followed_by("background-color", &[':'])
        || followed_by("color", &['=', ':'])
}

/// The files that are not a picture in the text already.
pub fn own_files(letter: &Letter) -> impl Iterator<Item = &Attachment> {
    letter.attachments.iter().filter(|file| {
        let is_shown = file.content_id.as_ref().is_some_and(|id| {
            letter
                .html
                .as_ref()
                .is_some_and(|html| html.contains(&format!("cid:{id}")))
        });
        !(file.inline && is_shown)
    })
}

/// The letter as a whole document. `is_whole` draws everything, also what it answers.
pub fn draw(
    account: &str,
    letter: &Letter,
    paper: &Paper,
    has_images: bool,
    is_whole: bool,
) -> Drawn {
    let is_white = letter.html.as_deref().is_some_and(has_colors);
    let body = match &letter.html {
        None => text_to_html(letter.text.as_deref().unwrap_or_default()),
        Some(html) => {
            let mut nodes = parse(html);
            show_pictures(&mut nodes, account, &letter.summary.id, &letter.attachments);
            if !has_images {
                box_pictures(&mut nodes);
            }
            if !is_whole {
                fold_quote(&mut nodes);
            }
            if is_blank(&nodes) {
                String::new()
            } else {
                write(&nodes)
            }
        }
    };
    let (ink, link) = if is_white {
        ("#1a1a1a", "#0b57d0")
    } else {
        (paper.ink.as_str(), paper.link.as_str())
    };
    let pictures = if has_images {
        "runova-mail: data: https:"
    } else {
        "runova-mail: data:"
    };
    let scheme = if paper.is_dark && !is_white {
        "dark"
    } else {
        "light"
    };
    let (padding, background) = if is_white {
        ("16px", "#fff")
    } else {
        ("4px 0", "transparent")
    };
    let document = format!(
        "<!doctype html><html><head><meta charset=\"utf-8\">\
<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src {pictures}\">\
<meta name=\"viewport\" content=\"width=device-width,maximum-scale=5\">\
<style>{STYLE_START}\
:root{{color-scheme:{scheme}}}\
body{{padding:{padding};color:{};background:{background}}}a{{color:{}}}</style></head><body>{body}</body></html>",
        css_color(ink),
        css_color(link),
    );
    Drawn { document, is_white }
}

/// A color comes from the app itself. Nothing else gets into the style either way.
fn css_color(text: &str) -> String {
    text.chars()
        .filter(|c| c.is_ascii_alphanumeric() || "#(),.% ".contains(*c))
        .collect()
}

const STYLE_START: &str = "\
html{-webkit-text-size-adjust:100%}\
body{box-sizing:border-box;width:fit-content;min-width:100%;margin:0;font:15px/1.55 -apple-system,system-ui,sans-serif;overflow-wrap:break-word}\
img{max-width:100%;height:auto}\
.runova_picture{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;max-width:100%;padding:2px 8px;overflow:hidden;border-radius:8px;background:rgba(128,128,128,.16);font:12px/1.3 system-ui,sans-serif;text-align:center}\
pre,.plain{white-space:pre-wrap;font:inherit;margin:0}\
blockquote{margin:8px 0 8px 2px;padding-left:12px;border-left:3px solid rgba(128,128,128,.45)}\
p{margin:0 0 8px}\
.earlier{margin-top:12px}\
.earlier>summary{display:inline-block;list-style:none;padding:4px 14px;border-radius:999px;line-height:18px;font-size:12px;letter-spacing:1px;background:rgba(128,128,128,.22)}\
.earlier>summary::-webkit-details-marker{display:none}\
.earlier[open]>summary{margin-bottom:8px}";

#[cfg(test)]
mod tests {
    use super::*;

    fn letter(html: &str) -> Letter {
        let mut letter = Letter {
            html: Some(html.to_owned()),
            ..Letter::default()
        };
        letter.summary.id = "m1".to_owned();
        letter
    }

    fn plain(text: &str) -> Letter {
        Letter {
            text: Some(text.to_owned()),
            ..Letter::default()
        }
    }

    fn dark() -> Paper {
        Paper {
            is_dark: true,
            ink: "#eee".to_owned(),
            link: "#8ab".to_owned(),
        }
    }

    fn body(letter: &Letter, has_images: bool) -> String {
        let document = draw("a1", letter, &dark(), has_images, false).document;
        let (_, rest) = document.split_once("<body>").unwrap();
        rest.strip_suffix("</body></html>").unwrap().to_owned()
    }

    fn picture(index: i32, id: &str) -> Attachment {
        Attachment {
            index,
            file_name: "a.png".to_owned(),
            content_type: "image/png".to_owned(),
            size: 3,
            content_id: Some(id.to_owned()),
            inline: true,
        }
    }

    #[test]
    fn a_picture_it_brought_along_comes_from_the_app() {
        let mut letter = letter("<img src=\"cid:a%40b\"><img src=\"cid:other\" alt=\"Other\">");
        letter.attachments = vec![picture(2, "a@b")];

        assert_eq!(
            body(&letter, false),
            "<img src=\"runova-mail://file/a1/m1/2\"><span class=\"runova_picture\">Other</span>"
        );
    }

    #[test]
    fn a_picture_from_the_internet_is_a_box_until_it_may_load() {
        let letter = letter(
            "<img src=\"https://x.test/a.png\" width=\"40\" height=\"30px\" alt=\"A cat\">\
<img src=\"https://x.test/count.gif\" width=\"1\" height=\"1\" alt=\"x\"><img src=\"https://x.test/b.png\">",
        );

        assert_eq!(
            body(&letter, false),
            "<span class=\"runova_picture\" style=\"width:40px;height:30px;\">A cat</span>"
        );
        assert!(body(&letter, true).contains("https://x.test/b.png"));
        let policy = |images| draw("a1", &letter, &dark(), images, false).document;
        assert!(!policy(false).contains("https:"));
        assert!(policy(true).contains("img-src runova-mail: data: https:\""));
    }

    #[test]
    fn what_a_letter_answers_is_folded_away() {
        let fold = "<details class=\"earlier\"><summary aria-label=\"Show what this answers\">\u{2022}\u{2022}\u{2022}</summary>";
        for (html, drawn) in [
            (
                "<p>Yes</p><div class=\"gmail_quote\">Old</div><br>",
                format!("<p>Yes</p>{fold}<div class=\"gmail_quote\">Old</div><br></details>"),
            ),
            (
                "<div><p>Yes</p><blockquote type=\"cite\">Old</blockquote></div>",
                format!(
                    "<div><p>Yes</p>{fold}<blockquote type=\"cite\">Old</blockquote></details></div>"
                ),
            ),
            (
                "<p>Yes</p><div class=\"moz-cite-prefix\">Kim wrote:</div><blockquote>Old</blockquote>",
                format!(
                    "<p>Yes</p>{fold}<div class=\"moz-cite-prefix\">Kim wrote:</div><blockquote>Old</blockquote></details>"
                ),
            ),
        ] {
            assert_eq!(body(&letter(html), false), drawn);
        }
        for html in [
            "<div class=\"gmail_quote\">Nothing else</div>",
            "<p>a</p><blockquote type=\"cite\">Old</blockquote><p>Answered below</p>",
            "<p>a</p><blockquote>Not cited</blockquote>",
        ] {
            assert_eq!(body(&letter(html), false), html);
        }
        let whole = draw(
            "a1",
            &letter("<p>Yes</p><div class=\"runova_quote\">Old</div>"),
            &dark(),
            false,
            true,
        );
        assert!(!whole.document.contains("details class"));
    }

    #[test]
    fn plain_text_gets_links_and_folds_its_quote() {
        assert_eq!(
            body(
                &plain("See https://x.test/a?b=1&c=2. Or (www.y.test), <b>\r\n"),
                false
            ),
            "<div class=\"plain\">See <a href=\"https://x.test/a?b=1&amp;c=2\">https://x.test/a?b=1&amp;c=2</a>. \
Or (<a href=\"https://www.y.test\">www.y.test</a>), &lt;b&gt;</div>"
        );
        assert_eq!(
            body(&plain("https:// and xhttp://a www."), false),
            "<div class=\"plain\">https:// and xhttp://a www.</div>"
        );
        let answer = body(&plain("Yes\n\n> Can you?\n> Kim\n"), false);
        assert!(
            answer.starts_with("<div class=\"plain\">Yes</div><details"),
            "{answer}"
        );
        assert!(
            answer.ends_with("&gt; Can you?\n&gt; Kim</div></details>"),
            "{answer}"
        );
        assert!(!body(&plain("> only a quote"), false).contains("details"));
    }

    #[test]
    fn a_letter_with_colors_stays_on_white_paper() {
        for html in [
            "<p style=\"color: red\">a</p>",
            "<table bgcolor=\"#fff\"></table>",
            "<style>p{background:#eee}</style>",
            "<font color=\"blue\">a</font>",
        ] {
            assert!(
                draw("a1", &letter(html), &dark(), false, false).is_white,
                "{html}"
            );
        }
        let own = draw(
            "a1",
            &letter("<p>The color is red, background: no.</p>"),
            &dark(),
            false,
            false,
        );
        assert!(
            own.is_white,
            "words count too, which only costs a white page"
        );
        let none = draw("a1", &letter("<p>a</p>"), &dark(), false, false);
        assert!(!none.is_white);
        assert!(none.document.contains("color-scheme:dark"));
        assert!(none.document.contains("color:#eee"));
    }

    #[test]
    fn a_wide_letter_is_not_held_at_full_size() {
        // With a scale of its own the phone would cut it off instead of drawing all of it smaller.
        let document = draw(
            "a1",
            &letter("<table width=900></table>"),
            &dark(),
            false,
            false,
        )
        .document;
        assert!(document.contains("width=device-width"));
        assert!(!document.contains("initial-scale"));
    }

    #[test]
    fn nothing_gets_out_of_the_colors() {
        let paper = Paper {
            is_dark: false,
            ink: "red}</style><img>".to_owned(),
            link: "rgba(1, 2, 3, 0.5)".to_owned(),
        };
        let document = draw("a1", &letter("<p>a</p>"), &paper, false, false).document;

        assert!(document.contains("color:redstyleimg;"));
        assert!(document.contains("a{color:rgba(1, 2, 3, 0.5)}"));
    }

    #[test]
    fn a_picture_in_the_text_is_not_a_file_below_it_too() {
        let mut letter = letter("<img src=\"cid:a\">");
        letter.attachments = vec![picture(0, "a"), picture(1, "b")];

        assert_eq!(own_files(&letter).map(|f| f.index).collect::<Vec<_>>(), [1]);
    }
}
