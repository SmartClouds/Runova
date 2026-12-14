import Foundation

/// What letters can be marked with.
enum Mark: CaseIterable { case bold, italic, underline, strike }

/// Where the cursor is, for the buttons.
struct EditorState: Equatable {
    var marks: Set<Mark> = []
    var kind: LineKind = .plain
    var link: String?
}

extension NSAttributedString.Key {
    /// The address a word leads to. Not the system's own key, as that one opens it on a tap.
    static let mailLink = NSAttributedString.Key("com.runovahq.mail.link")

    fileprivate static func mail(_ mark: Mark) -> NSAttributedString.Key {
        switch mark {
        case .bold: return NSAttributedString.Key("com.runovahq.mail.bold")
        case .italic: return NSAttributedString.Key("com.runovahq.mail.italic")
        case .underline: return NSAttributedString.Key("com.runovahq.mail.underline")
        case .strike: return NSAttributedString.Key("com.runovahq.mail.strike")
        }
    }
}

extension Run {
    fileprivate var marks: Set<Mark> {
        var marks: Set<Mark> = []
        if bold { marks.insert(.bold) }
        if italic { marks.insert(.italic) }
        if underline { marks.insert(.underline) }
        if strike { marks.insert(.strike) }
        return marks
    }

    fileprivate init(_ text: String, _ marks: Set<Mark>, _ link: String?) {
        self.init(
            text: text, bold: marks.contains(.bold), italic: marks.contains(.italic),
            underline: marks.contains(.underline), strike: marks.contains(.strike), link: link)
    }
}

/// The text of a letter while somebody writes it: words with marks, in lines of a kind. It knows what
/// typing, erasing and the buttons mean, and nothing about how any of it is drawn.
final class RichBuffer {
    let text: NSMutableAttributedString
    private(set) var kinds: [LineKind] = [.plain]

    /// Puts words in the place of others, as if somebody typed them, and ends in `changed`.
    var replace: (NSRange, String) -> Void = { _, _ in }

    /// Marks for the next letters, chosen with nothing selected.
    private var chosen: Set<Mark>?
    /// The text as it was at the last look, to know what a change took away.
    private var before = NSAttributedString()

    init(text: NSMutableAttributedString = NSMutableAttributedString()) {
        self.text = text
    }

    private var words: NSString { text.string as NSString }

    private func looked() { before = NSAttributedString(attributedString: text) }

    // What is in it

    func show(_ rich: RichText) {
        let built = NSMutableAttributedString()
        for (index, line) in rich.lines.enumerated() {
            if index > 0 { built.append(NSAttributedString(string: "\n")) }
            for run in line.runs {
                built.append(NSAttributedString(string: run.text, attributes: Self.attributes(run.marks, run.link)))
            }
        }
        kinds = rich.lines.isEmpty ? [.plain] : rich.lines.map(\.kind)
        chosen = nil
        text.setAttributedString(built)
        looked()
    }

    func read() -> RichText {
        RichText(
            lines: zip(lines(), kinds).map { range, kind in
                var runs: [Run] = []
                text.enumerateAttributes(in: range) { attributes, part, _ in
                    let run = Run(words.substring(with: part), Self.marks(attributes), attributes[.mailLink] as? String)
                    if var last = runs.last, last.marks == run.marks, last.link == run.link {
                        last.text += run.text
                        runs[runs.count - 1] = last
                    } else if !run.text.isEmpty {
                        runs.append(run)
                    }
                }
                return Line(kind: kind, runs: runs)
            })
    }

    /// Where each line is, without what ends it.
    func lines() -> [NSRange] {
        var found: [NSRange] = []
        var start = 0
        while true {
            let rest = NSRange(location: start, length: words.length - start)
            let end = words.range(of: "\n", options: .literal, range: rest)
            if end.location == NSNotFound {
                found.append(rest)
                return found
            }
            found.append(NSRange(location: start, length: end.location - start))
            start = end.location + 1
        }
    }

    func line(at place: Int) -> Int { Self.breaks(words.substring(to: place)) }

    private static func breaks(_ text: String) -> Int { text.utf16.reduce(0) { $1 == 10 ? $0 + 1 : $0 } }

    static func marks(_ attributes: [NSAttributedString.Key: Any]) -> Set<Mark> {
        Set(Mark.allCases.filter { attributes[.mail($0)] != nil })
    }

    private static func attributes(_ marks: Set<Mark>, _ link: String?) -> [NSAttributedString.Key: Any] {
        var all: [NSAttributedString.Key: Any] = [:]
        for mark in marks { all[.mail(mark)] = true }
        if let link { all[.mailLink] = link }
        return all
    }

    func state(_ selection: NSRange) -> EditorState {
        EditorState(
            marks: chosen ?? marks(selection), kind: kinds[line(at: selection.location)], link: link(near: selection)?.0)
    }

    private func marks(_ selection: NSRange) -> Set<Mark> {
        if selection.length == 0 {
            return selection.location == 0
                ? [] : Self.marks(text.attributes(at: selection.location - 1, effectiveRange: nil))
        }
        var all = Set(Mark.allCases)
        text.enumerateAttributes(in: selection) { attributes, part, _ in
            // Nobody sees whether the end of a line is bold.
            if words.substring(with: part) != "\n" { all.formIntersection(Self.marks(attributes)) }
        }
        return all
    }

    /// The link that is selected, or that the cursor stands in or behind.
    private func link(near selection: NSRange) -> (String, NSRange)? {
        let whole = NSRange(location: 0, length: text.length)
        let places = selection.length > 0 ? Array(selection.location..<NSMaxRange(selection)) : [selection.location, selection.location - 1]
        for place in places where place >= 0 && place < text.length {
            var range = NSRange()
            let found = text.attribute(.mailLink, at: place, longestEffectiveRange: &range, in: whole) as? String
            if let found { return (found, range) }
        }
        return nil
    }

    // The buttons

    func toggle(_ mark: Mark, _ selection: NSRange) {
        if selection.length == 0 {
            chosen = (chosen ?? marks(selection)).symmetricDifference([mark])
            return
        }
        if marks(selection).contains(mark) {
            text.removeAttribute(.mail(mark), range: selection)
        } else {
            text.addAttribute(.mail(mark), value: true, range: selection)
        }
        looked()
    }

    /// Makes the lines that are selected of this kind, or plain when they are that already.
    func toggle(_ kind: LineKind, _ selection: NSRange) {
        let lines = line(at: selection.location)...line(at: NSMaxRange(selection))
        let next = kinds[lines].allSatisfy { $0 == kind } ? .plain : kind
        for line in lines { kinds[line] = next }
    }

    /// Makes a link of what is selected, or puts the address itself there. An empty one takes it away.
    /// Says where the cursor belongs after it.
    func link(_ address: String, _ selection: NSRange) -> Int {
        var range = selection
        if range.length == 0, let found = link(near: selection) { range = found.1 }
        text.removeAttribute(.mailLink, range: range)
        looked()
        if address.isEmpty { return NSMaxRange(selection) }
        if range.length == 0 {
            replace(range, address)
            range.length = (address as NSString).length
        }
        text.addAttribute(.mailLink, value: address, range: range)
        looked()
        return NSMaxRange(range)
    }

    // Typing

    /// The cursor went somewhere by itself.
    func moved() { chosen = nil }

    /// Enter in an empty line of a list ends the list. True when that is all it does.
    func enters(_ selection: NSRange) -> Bool {
        let at = line(at: selection.location)
        guard selection.length == 0, kinds[at] != .plain, lines()[at].length == 0 else { return false }
        kinds[at] = .plain
        return true
    }

    /// Erasing at the start of a line takes its mark first. True when that is all it does.
    func erases(_ selection: NSRange) -> Bool {
        let at = line(at: selection.location)
        guard selection.length == 0, kinds[at] != .plain, lines()[at].location == selection.location else { return false }
        kinds[at] = .plain
        return true
    }

    /// Follows what was typed, pasted, corrected or erased. `range` is what is new, and it is `longer`
    /// than what it came in the place of.
    func changed(_ range: NSRange, longer: Int) {
        let gone = NSRange(location: range.location, length: range.length - longer)
        let removed = (before.string as NSString).substring(with: gone)
        let added = words.substring(with: range)
        let at = line(at: range.location)
        let kind = kinds[at]
        kinds.removeSubrange((at + 1)..<(at + 1 + Self.breaks(removed)))
        kinds.insert(contentsOf: repeatElement(kind, count: Self.breaks(added)), at: at + 1)
        mark(range, gone, same: (added as NSString).commonPrefix(with: removed, options: .literal).utf16.count)
        chosen = nil
        looked()
        if added.isEmpty && removed.contains("\n") && lines()[at].length == 0 { kinds[at] = .plain }
        if added == " " && kind == .plain { begin(at, NSMaxRange(range)) }
    }

    /// New words get the marks that were chosen, or those of what they come after or in the place of.
    private func mark(_ range: NSRange, _ gone: NSRange, same: Int) {
        let first = gone.length > 0 ? gone.location : gone.location - 1
        let last = gone.length > 0 ? NSMaxRange(gone) - 1 : gone.location
        func at(_ place: Int) -> [NSAttributedString.Key: Any] {
            place >= 0 && place < before.length ? before.attributes(at: place, effectiveRange: nil) : [:]
        }
        let around = at(first)
        // Only what is written inside a link is part of it.
        let link = around[.mailLink] as? String
        let isInside = link != nil && link == at(last)[.mailLink] as? String
        let plain = Self.marks(around)
        for place in range.location..<NSMaxRange(range) {
            let isNew = place - range.location >= same
            let marks = isNew ? chosen ?? plain : Self.marks(at(place))
            let one = NSRange(location: place, length: 1)
            for mark in Mark.allCases { text.removeAttribute(.mail(mark), range: one) }
            text.removeAttribute(.mailLink, range: one)
            text.addAttributes(Self.attributes(marks, isInside ? link : nil), range: one)
        }
    }

    /// A dash or a number at the start of a line begins a list.
    private func begin(_ at: Int, _ cursor: Int) {
        let line = lines()[at]
        guard cursor == NSMaxRange(line) else { return }
        switch words.substring(with: line) {
        case "- ", "* ": kinds[at] = .bullet
        case "1. ", "1) ": kinds[at] = .number
        case "> ": kinds[at] = .quote
        default: return
        }
        replace(line, "")
    }
}
