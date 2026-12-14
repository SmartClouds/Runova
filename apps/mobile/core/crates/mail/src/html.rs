//! A small reader and writer for HTML. All of it comes from the mail server, which has parsed, cleaned
//! and written it out again, so this only has to understand well-formed text. Whatever else comes in
//! ends up as words, never as an error, and nothing in it is ever run: the web view that draws a
//! letter has no scripts.

/// Deeper than this nobody nests on purpose. What is below stays, without its tags.
const MAX_DEPTH: usize = 200;

const VOID: [&str; 8] = ["br", "img", "hr", "col", "wbr", "input", "meta", "link"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Node {
    Text(String),
    Element(Element),
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Element {
    pub tag: String,
    pub attributes: Vec<(String, String)>,
    pub children: Vec<Node>,
}

impl Element {
    pub fn new(tag: &str) -> Self {
        Self {
            tag: tag.to_owned(),
            ..Self::default()
        }
    }

    pub fn attribute(&self, name: &str) -> Option<&str> {
        self.attributes
            .iter()
            .find(|(n, _)| n == name)
            .map(|(_, value)| value.as_str())
    }

    pub fn set(&mut self, name: &str, value: &str) {
        match self.attributes.iter_mut().find(|(n, _)| n == name) {
            Some((_, there)) => value.clone_into(there),
            None => self.attributes.push((name.to_owned(), value.to_owned())),
        }
    }

    pub fn has_class(&self, name: &str) -> bool {
        self.attribute("class")
            .is_some_and(|all| all.split_ascii_whitespace().any(|one| one == name))
    }
}

impl Node {
    pub fn element(&self) -> Option<&Element> {
        match self {
            Self::Element(element) => Some(element),
            Self::Text(_) => None,
        }
    }

    /// Nothing that anybody would see.
    pub fn is_blank(&self) -> bool {
        match self {
            Self::Text(text) => text.trim().is_empty(),
            Self::Element(element) => {
                !matches!(element.tag.as_str(), "img" | "hr") && is_blank(&element.children)
            }
        }
    }
}

pub fn is_blank(nodes: &[Node]) -> bool {
    nodes.iter().all(Node::is_blank)
}

/// The words of it, without any of the marks.
pub fn words(nodes: &[Node]) -> String {
    let mut out = String::new();
    collect_words(nodes, &mut out);
    out
}

fn collect_words(nodes: &[Node], out: &mut String) {
    for node in nodes {
        match node {
            Node::Text(text) => out.push_str(text),
            Node::Element(element) if element.tag == "br" => out.push('\n'),
            Node::Element(element) if element.tag == "style" => {}
            Node::Element(element) => collect_words(&element.children, out),
        }
    }
}

/// Goes through every element, parents first.
pub fn visit<'a>(nodes: &'a [Node], see: &mut impl FnMut(&'a Element)) {
    for node in nodes {
        if let Node::Element(element) = node {
            see(element);
            visit(&element.children, see);
        }
    }
}

struct Reader<'a> {
    rest: &'a str,
}

enum Token<'a> {
    Text(&'a str),
    Open(Element, bool),
    Close(String),
    Nothing,
}

fn is_name(letter: char) -> bool {
    letter.is_ascii_alphanumeric() || matches!(letter, '-' | '_' | ':')
}

impl<'a> Reader<'a> {
    fn take(&mut self, bytes: usize) -> &'a str {
        let (taken, rest) = self.rest.split_at(bytes);
        self.rest = rest;
        taken
    }

    fn take_while(&mut self, is_in: impl Fn(char) -> bool) -> &'a str {
        let end = self.rest.find(|c| !is_in(c)).unwrap_or(self.rest.len());
        self.take(end)
    }

    fn next(&mut self) -> Option<Token<'a>> {
        if self.rest.is_empty() {
            return None;
        }
        if !self.rest.starts_with('<') {
            let end = self.rest.find('<').unwrap_or(self.rest.len());
            return Some(Token::Text(self.take(end)));
        }
        let after = &self.rest[1..];
        if after.starts_with("!--") {
            let end = self.rest.find("-->").map_or(self.rest.len(), |at| at + 3);
            self.take(end);
            return Some(Token::Nothing);
        }
        if after.starts_with(['!', '?']) {
            let end = self.rest.find('>').map_or(self.rest.len(), |at| at + 1);
            self.take(end);
            return Some(Token::Nothing);
        }
        if let Some(name) = after.strip_prefix('/')
            && name.starts_with(|c: char| c.is_ascii_alphabetic())
        {
            self.take(2);
            let name = self.take_while(is_name).to_ascii_lowercase();
            let end = self.rest.find('>').map_or(self.rest.len(), |at| at + 1);
            self.take(end);
            return Some(Token::Close(name));
        }
        if after.starts_with(|c: char| c.is_ascii_alphabetic()) {
            self.take(1);
            return Some(self.open());
        }
        // A lone one is a letter like any other.
        Some(Token::Text(self.take(1)))
    }

    fn open(&mut self) -> Token<'a> {
        let mut element = Element::new(&self.take_while(is_name).to_ascii_lowercase());
        loop {
            self.take_while(|c| c.is_whitespace());
            if self.rest.is_empty() {
                return Token::Open(element, false);
            }
            if self.rest.starts_with("/>") {
                self.take(2);
                return Token::Open(element, true);
            }
            if self.rest.starts_with('>') {
                self.take(1);
                return Token::Open(element, false);
            }
            let name = self
                .take_while(|c| !c.is_whitespace() && !matches!(c, '=' | '>' | '/'))
                .to_ascii_lowercase();
            if name.is_empty() {
                // A stray sign between the attributes.
                let first = self.rest.chars().next().map_or(0, char::len_utf8);
                self.take(first);
                continue;
            }
            self.take_while(|c| c.is_whitespace());
            let mut value = "";
            if self.rest.starts_with('=') {
                self.take(1);
                self.take_while(|c| c.is_whitespace());
                value = match self.rest.chars().next() {
                    Some(quote @ ('"' | '\'')) => {
                        self.take(1);
                        let text = self.take_while(|c| c != quote);
                        self.take(usize::from(!self.rest.is_empty()));
                        text
                    }
                    _ => self.take_while(|c| !c.is_whitespace() && c != '>'),
                };
            }
            if element.attribute(&name).is_none() {
                element.attributes.push((name, unescape(value)));
            }
        }
    }
}

pub fn parse(html: &str) -> Vec<Node> {
    let mut reader = Reader { rest: html };
    // The root, and below it every element that is still open.
    let mut open = vec![Element::default()];
    while let Some(token) = reader.next() {
        match token {
            Token::Nothing => {}
            Token::Text(text) => push(&mut open, Node::Text(unescape(text))),
            Token::Open(element, is_closed) => {
                if element.tag == "style" && !is_closed {
                    let end = reader.rest.find("</style").unwrap_or(reader.rest.len());
                    let css = reader.take(end).to_owned();
                    let mut style = element;
                    style.children.push(Node::Text(css));
                    push(&mut open, Node::Element(style));
                } else if is_closed || VOID.contains(&element.tag.as_str()) {
                    push(&mut open, Node::Element(element));
                } else if open.len() <= MAX_DEPTH {
                    open.push(element);
                }
            }
            Token::Close(tag) => {
                if let Some(at) = open.iter().skip(1).rposition(|e| e.tag == tag) {
                    while open.len() > at + 1 {
                        close_last(&mut open);
                    }
                }
            }
        }
    }
    while open.len() > 1 {
        close_last(&mut open);
    }
    open.pop().map(|root| root.children).unwrap_or_default()
}

fn push(open: &mut [Element], node: Node) {
    if let Some(parent) = open.last_mut() {
        match (parent.children.last_mut(), node) {
            (Some(Node::Text(before)), Node::Text(more)) => before.push_str(&more),
            (_, node) => parent.children.push(node),
        }
    }
}

fn close_last(open: &mut Vec<Element>) {
    if let Some(done) = open.pop() {
        push(open, Node::Element(done));
    }
}

pub fn write(nodes: &[Node]) -> String {
    let mut out = String::new();
    write_into(nodes, &mut out);
    out
}

fn write_into(nodes: &[Node], out: &mut String) {
    for node in nodes {
        match node {
            Node::Text(text) => out.push_str(&escape(text)),
            Node::Element(element) => {
                out.push('<');
                out.push_str(&element.tag);
                for (name, value) in &element.attributes {
                    out.push(' ');
                    out.push_str(name);
                    out.push_str("=\"");
                    out.push_str(&escape(value));
                    out.push('"');
                }
                out.push('>');
                if VOID.contains(&element.tag.as_str()) {
                    continue;
                }
                if element.tag == "style" {
                    // Its text is not HTML, and must not end the element either.
                    out.push_str(&words_of_style(element).replace("</", "<\\/"));
                } else {
                    write_into(&element.children, out);
                }
                out.push_str("</");
                out.push_str(&element.tag);
                out.push('>');
            }
        }
    }
}

fn words_of_style(element: &Element) -> String {
    element
        .children
        .iter()
        .filter_map(|node| match node {
            Node::Text(text) => Some(text.as_str()),
            Node::Element(_) => None,
        })
        .collect()
}

pub fn escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for letter in text.chars() {
        match letter {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\u{a0}' => out.push_str("&nbsp;"),
            _ => out.push(letter),
        }
    }
    out
}

/// The named ones that text in the wild has. The server writes the others as the letter itself.
const NAMED: [(&str, &str); 14] = [
    ("amp", "&"),
    ("lt", "<"),
    ("gt", ">"),
    ("quot", "\""),
    ("apos", "'"),
    ("nbsp", "\u{a0}"),
    ("copy", "\u{a9}"),
    ("reg", "\u{ae}"),
    ("hellip", "\u{2026}"),
    ("ndash", "\u{2013}"),
    ("bull", "\u{2022}"),
    ("rsquo", "\u{2019}"),
    ("lsquo", "\u{2018}"),
    ("euro", "\u{20ac}"),
];
const LONGEST_NAME: usize = 10;

pub fn unescape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        rest = &rest[at..];
        let end = rest
            .char_indices()
            .take(LONGEST_NAME)
            .find(|(_, c)| *c == ';')
            .map(|(end, _)| end);
        match end.and_then(|end| Some((end, letter_of(&rest[1..end])?))) {
            Some((end, letter)) => {
                out.push_str(&letter);
                rest = &rest[end + 1..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

fn letter_of(name: &str) -> Option<String> {
    if let Some(number) = name.strip_prefix('#') {
        let code = match number.strip_prefix(['x', 'X']) {
            Some(hex) => u32::from_str_radix(hex, 16).ok()?,
            None => number.parse().ok()?,
        };
        return char::from_u32(code)
            .filter(|c| *c != '\0')
            .map(String::from);
    }
    NAMED
        .iter()
        .find(|(one, _)| *one == name)
        .map(|(_, letter)| (*letter).to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_is_read_is_written_the_same() {
        for html in [
            "<p>Hello <b>you</b></p>",
            "<div class=\"a b\"><img src=\"cid:1\"><br>x &amp; y &lt; z</div>",
            "<table><tbody><tr><td width=\"10\">1</td></tr></tbody></table>",
            "<style>p > b { color: red }</style><p>1&nbsp;2</p>",
            "plain",
            "",
        ] {
            assert_eq!(write(&parse(html)), html);
        }
    }

    #[test]
    fn untidy_text_becomes_tidy() {
        for (html, tidy) in [
            ("<P ALIGN=center>a", "<p align=\"center\">a</p>"),
            ("<b>a</i></b>c", "<b>a</b>c"),
            ("<ul><li>a</ul>b", "<ul><li>a</li></ul>b"),
            ("a < b", "a &lt; b"),
            ("a <!-- <b> --> c<!doctype html>", "a  c"),
            ("<a href='x\"y'>z</a>", "<a href=\"x&quot;y\">z</a>"),
            ("<br/>&#65;&#x42;&bogus;&", "<br>AB&amp;bogus;&amp;"),
            ("<", "&lt;"),
            ("<b", "<b></b>"),
            ("<a href=\"", "<a href=\"\"></a>"),
            ("</nothing>", ""),
            ("é&é;", "é&amp;é;"),
        ] {
            assert_eq!(write(&parse(html)), tidy, "{html}");
        }
    }

    #[test]
    fn a_style_cannot_be_left() {
        let mut style = Element::new("style");
        let css = "a{}</style><b>".to_owned();
        style.children.push(Node::Text(css));

        assert_eq!(
            write(&[Node::Element(style)]),
            "<style>a{}<\\/style><b></style>"
        );
    }

    #[test]
    fn nesting_without_end_is_fine() {
        let html = format!("{}x", "<div>".repeat(100_000));

        assert_eq!(words(&parse(&html)), "x");
    }

    #[test]
    fn blank_is_what_nobody_sees() {
        assert!(is_blank(&parse("<p> <b></b>&nbsp;<br></p>")));
        assert!(!is_blank(&parse("<p><img src=\"cid:1\"></p>")));
        assert!(!is_blank(&parse("<p>a</p>")));
    }
}
