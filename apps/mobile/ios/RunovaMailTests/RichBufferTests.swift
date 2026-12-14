import XCTest

@testable import RunovaMail

/// A text field without a screen: what a keyboard does to the buffer, and where the cursor is after it.
private final class Typist {
    let buffer = RichBuffer()
    var cursor = NSRange()

    init(_ lines: Line...) {
        buffer.show(RichText(lines: lines))
        buffer.replace = { [unowned self] range, words in self.put(words, at: range) }
        cursor = NSRange(location: buffer.text.length, length: 0)
    }

    var words: String { wordsOf(buffer.read()) }
    var state: EditorState { buffer.state(cursor) }

    func put(_ words: String, at range: NSRange) {
        buffer.text.replaceCharacters(in: range, with: words)
        let length = (words as NSString).length
        cursor = NSRange(location: range.location + length, length: 0)
        buffer.changed(NSRange(location: range.location, length: length), longer: length - range.length)
    }

    func type(_ text: String) {
        for letter in text {
            if letter == "\n" && buffer.enters(cursor) { continue }
            put(String(letter), at: cursor)
        }
    }

    func erase() {
        if buffer.erases(cursor) { return }
        if cursor.length == 0 {
            guard cursor.location > 0 else { return }
            cursor = NSRange(location: cursor.location - 1, length: 1)
        }
        put("", at: cursor)
    }

    func select(_ from: Int, _ to: Int? = nil) {
        cursor = NSRange(location: from, length: (to ?? from) - from)
        buffer.moved()
    }

    func toggle(_ mark: Mark) { buffer.toggle(mark, cursor) }

    func toggle(_ kind: LineKind) { buffer.toggle(kind, cursor) }

    func link(_ address: String) { cursor = NSRange(location: buffer.link(address, cursor), length: 0) }
}

/// The same cases as `RichEditTest.kt`. The text is written as in `wordsOf`.
final class RichBufferTests: XCTestCase {
    func testItStartsWithWhatItIsGiven() {
        let marked = Run(text: "bold", bold: true, italic: false, underline: false, strike: false, link: nil)
        let link = Run(
            text: "here", bold: false, italic: true, underline: false, strike: false, link: "https://example.org")
        let lines = [
            line("Hello"), Line(kind: .bullet, runs: [plain("one "), marked]), Line(kind: .bullet, runs: [link]),
            line("", .number), line("said", .quote), line(""),
        ]
        let buffer = RichBuffer()
        buffer.show(RichText(lines: lines))

        XCTAssertEqual(buffer.read(), RichText(lines: lines))
        XCTAssertEqual(wordsOf(buffer.read()), "Hello|- one *bold*|- [_here_](https://example.org)|1. |> said|")
    }

    func testWhatIsTypedIsThere() {
        let field = Typist(line(""))
        field.type("Hi\nSam")
        XCTAssertEqual(field.words, "Hi|Sam")
    }

    func testAMarkIsPutOnWhatIsSelected() {
        let field = Typist(line("one two three"))
        field.select(4, 7)
        field.toggle(.bold)
        XCTAssertEqual(field.words, "one *two* three")
        field.select(0, 13)
        field.toggle(.italic)
        XCTAssertEqual(field.words, "_one __*two*__ three_")

        field.select(5, 6)
        XCTAssertEqual(field.state.marks, [.bold, .italic])
        field.toggle(.bold)
        XCTAssertEqual(field.words, "_one __*t*__w__*o*__ three_")
    }

    func testAMarkIsChosenForWhatComesNext() {
        let field = Typist(line("one "))
        field.toggle(.bold)
        XCTAssertEqual(field.state.marks, [.bold])
        field.type("two")
        XCTAssertEqual(field.words, "one *two*")

        field.toggle(.bold)
        XCTAssertEqual(field.state.marks, [])
        field.type(" three")
        XCTAssertEqual(field.words, "one *two* three")
    }

    func testAChosenMarkIsForgottenWhenTheCursorGoesElsewhere() {
        let field = Typist(line("one"))
        field.toggle(.bold)
        field.select(0)
        field.type("x")
        XCTAssertEqual(field.words, "xone")
    }

    func testAListIsMadeOfTheLinesThatAreSelected() {
        let field = Typist(line("one"), line("two"), line("three"))
        field.select(1, 5)
        field.toggle(.bullet)
        XCTAssertEqual(field.words, "- one|- two|three")
        XCTAssertEqual(field.state.kind, .bullet)
        field.toggle(.number)
        XCTAssertEqual(field.words, "1. one|1. two|three")
        field.toggle(.number)
        XCTAssertEqual(field.words, "one|two|three")
    }

    func testEnterGoesOnWithTheListAndAnEmptyLineEndsIt() {
        let field = Typist(line("one"))
        field.toggle(.bullet)
        field.type("\ntwo\n")
        XCTAssertEqual(field.words, "- one|- two|- ")
        field.type("\n")
        XCTAssertEqual(field.words, "- one|- two|")
        field.type("after")
        XCTAssertEqual(field.words, "- one|- two|after")
    }

    func testErasingAtTheStartOfALineTakesItsMarkFirst() {
        let field = Typist(line("one"), line("two", .bullet))
        field.select(4)
        field.erase()
        XCTAssertEqual(field.words, "one|two")
        field.erase()
        XCTAssertEqual(field.words, "onetwo")
    }

    func testTheVeryFirstLineLosesItsMarkToo() {
        let field = Typist(line("", .number))
        field.erase()
        XCTAssertEqual(field.words, "")
        XCTAssertEqual(field.state.kind, .plain)
    }

    func testADashMakesAList() {
        let field = Typist(line(""))
        field.type("- one\n")
        XCTAssertEqual(field.words, "- one|- ")
        field.erase()
        field.type("1. two")
        XCTAssertEqual(field.words, "- one|1. two")
        field.type("\n")
        field.erase()
        field.type("> three")
        XCTAssertEqual(field.words, "- one|1. two|> three")
    }

    func testADashInTheMiddleIsADash() {
        let field = Typist(line("a"))
        field.type(" - b")
        XCTAssertEqual(field.words, "a - b")
    }

    func testSeveralLinesArePastedIntoAList() {
        let field = Typist(line("one", .bullet), line("end"))
        field.put("\ntwo\nthree", at: NSRange(location: 3, length: 0))
        XCTAssertEqual(field.words, "- one|- two|- three|end")
    }

    func testLinesThatGrowTogetherKeepTheKindOfTheFirst() {
        let field = Typist(line("one", .bullet), line("two", .quote), line("three"))
        field.select(1, 11)
        field.erase()
        XCTAssertEqual(field.words, "- oee")
    }

    func testEverythingCanBeErased() {
        let field = Typist(line("one", .bullet), line("two", .number))
        field.select(0, 7)
        field.erase()
        XCTAssertEqual(field.words, "")
        field.type("new")
        XCTAssertEqual(field.words, "new")
    }

    func testAMarkGoesWithItsLastLetter() {
        let field = Typist(line("a"))
        field.toggle(.bold)
        field.type("b")
        field.erase()
        field.type("c")
        XCTAssertEqual(field.words, "ac")
    }

    func testALinkIsMadeChangedAndTakenAway() {
        let field = Typist(line("see the map"))
        field.select(8, 11)
        field.link("https://example.org")
        XCTAssertEqual(field.words, "see the [map](https://example.org)")

        field.select(9)
        XCTAssertEqual(field.state.link, "https://example.org")
        field.link("https://example.com")
        XCTAssertEqual(field.words, "see the [map](https://example.com)")

        field.select(9)
        field.link("")
        XCTAssertEqual(field.words, "see the map")
        XCTAssertNil(field.state.link)
    }

    func testWhatIsWrittenAfterALinkIsNotPartOfIt() {
        let field = Typist(line(""))
        field.link("https://example.org")
        field.type(" now")
        XCTAssertEqual(field.words, "[https://example.org](https://example.org) now")
    }

    func testWordsAreCorrectedWithoutLosingTheirMark() {
        let field = Typist(line(""))
        field.toggle(.bold)
        field.type("teh")
        field.put("the", at: NSRange(location: 0, length: 3))
        XCTAssertEqual(field.words, "*the*")
    }

    func testLettersOfTwoPartsStayWhole() {
        let field = Typist(line("a👋🏽b"))
        field.select(1, 5)
        field.toggle(.bold)
        XCTAssertEqual(field.words, "a*👋🏽*b")
        field.select(6)
        field.type("é🙂")
        XCTAssertEqual(field.words, "a*👋🏽*bé🙂")
    }
}
