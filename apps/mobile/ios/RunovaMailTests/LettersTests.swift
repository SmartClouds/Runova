import XCTest

@testable import RunovaMail

/// Reading a conversation, and writing a letter. Their names and pictures are those of the Android tests.
final class LettersTests: StageCase {
    private let lent = FileOnPhone(path: "/data/blob", name: "House rules.pdf", contentType: "application/pdf")

    private func reading(_ view: ReaderView = reader()) -> MailView { mailView { $0.reader = view } }

    private func writing(_ change: (inout ComposerView) -> Void = { _ in }) -> MailView {
        let letter = composer(change)
        return mailView { $0.composer = letter }
    }

    func testAConversationOpensAtItsNewestLetter() throws {
        let stage = show(reading())
        try stage.snapshot("reader")
        stage.tap("Older conversation")
        stage.tap("Reply")
        stage.tap("All")
        stage.tap("Forward")
        stage.tap("Back")
        stage.assertAsked(
            "openThread 1/b", "answer 1 m2 reply", "answer 1 m2 replyAll", "answer 1 m2 forward", "closeThread")
        try show(reading(), dark: false).snapshot("reader-light")
        try show(
            reading(), size: CGSize(width: 320, height: 568),
            answers: ["letter": letter { ($0.files, $0.hasHiddenPictures) = ([pdf, picture], true) }]
        ).snapshot("reader-small")
    }

    func testPicturesAreShownOnDemand() throws {
        let stage = show(reading(), answers: ["letter": letter { $0.hasHiddenPictures = true }])
        try stage.snapshot("reader-pictures")
        XCTAssertEqual(stage.page?.mayLoad, false)
        stage.tap("Always from Noor Haddad")
        stage.assertAsked("setPicturesFrom noor@example.org true")
        XCTAssertEqual(stage.page?.mayLoad, true)
    }

    func testALetterThatMayBeATrickShowsWhereItsLinksLead() throws {
        let trick = letter { ($0.warning, $0.hasHiddenPictures) = ("This may not be from Noor Haddad.", true) }
        let stage = show(reading(), answers: ["letter": trick])
        XCTAssertFalse(stage.has("Always from Noor Haddad"))
        stage.page?.onLink("https://example.net/login")
        stage.settle()
        try stage.snapshot("reader-warning-link")
        stage.assertAsked()
        stage.tap("Open it")
        stage.assertAsked("link https://example.net/login")
    }

    func testLinksOpenWhereTheyBelong() {
        let stage = show(reading())
        stage.page?.onLink("https://example.org/map")
        stage.page?.onLink("mailto:lee@example.org?subject=Hi")
        stage.assertAsked("link https://example.org/map", "writeToLink mailto:lee@example.org?subject=Hi")
        stage.page?.onHold("https://example.org/map")
        stage.settle()
        stage.tap("Copy the address")
        stage.assertAsked("copy https://example.org/map")
    }

    func testFilesAreOpenedSavedAndShared() throws {
        let stage = show(reading(), answers: ["letter": letter { $0.files = [pdf, picture] }, "file": lent])
        stage.tap("House rules.pdf")
        stage.assertAsked("file 1 m2 0", "open House rules.pdf")
        stage.tap("More for House rules.pdf")
        try stage.snapshot("reader-file")
        stage.tap("Save on this phone")
        stage.assertAsked("file 1 m2 0", "save House rules.pdf")
        stage.core.refuses("file", "There is no connection to your mail server.")
        stage.tap("The door, seen from the street.jpg")
        XCTAssertTrue(stage.has("There is no connection to your mail server."))
    }

    func testSomebodyIsBlockedAfterAQuestion() throws {
        let stage = show(reading(), dark: false)
        stage.tap("Details")
        try stage.snapshot("reader-details")
        stage.tap("Noor Haddad <noor@example.org>")
        try stage.snapshot("reader-person")
        stage.tap("Block")
        try stage.snapshot("reader-block-light")
        stage.assertAsked()
        stage.tap("Block")
        stage.assertAsked("saveSender 1 noor@example.org false")
    }

    func testOneLetterAloneIsThrownAway() throws {
        let stage = show(reading())
        stage.tap("More for this message")
        try stage.snapshot("reader-letter-menu")
        stage.tap("Move to the trash")
        stage.assertAsked("actOnLetter 1 m2 trash")
        stage.tap("More")
        try stage.snapshot("reader-more")
    }

    func testWhatKeepsALetterAwayIsSaid() throws {
        let sent = card("m3", me, "See you then.", "2026-12-14T10:00", opens: true) {
            ($0.going, $0.problem) = (.failed, "The sending service refused it.")
        }
        let failures = [DeliveryView(address: "noor@example.org", text: "The mailbox is full.")]
        try show(reading(reader([sent])), answers: ["letter": letter { $0.failures = failures }]).snapshot("reader-failed")

        let stage = show(reading())
        stage.core.refuses("letter", "There is no connection to your mail server.")
        stage.view = reading(reader([card("m8", lee, "Tickets", "2026-12-14T08:00", opens: true)]) { $0.thread = "b" })
        try stage.snapshot("reader-no-letter")
        stage.core.answers["letter"] = letter { $0.document = "The tickets." }
        stage.tap("Try again")
        XCTAssertEqual(stage.page?.document, "The tickets.")

        // Nothing but a text is an answer to a letter, so this one never comes.
        try show(reading(), answers: ["letter": 1]).snapshot("reader-loading")
        let gone = reader([]) { ($0.problem, $0.answers) = ("It is not there any more.", nil) }
        try show(reading(gone)).snapshot("reader-gone")
    }

    func testALetterThatWaitsForItsTimeIsCalledBack() {
        let later = card("m4", me, "Happy new year!", "2026-12-14T10:00", opens: true) {
            ($0.going, $0.sendAt) = (.scheduled, at("2027-01-01T08:00"))
        }
        let stage = show(reading(reader([later])))
        stage.tap("Do not send")
        stage.assertAsked("cancelSending 1 m4")
    }

    func testALetterIsWrittenAndSent() throws {
        let stage = show(writing())
        try stage.snapshot("composer-new")
        // The cursor is in the first field.
        stage.type("noor@example.org,")
        stage.assertAsked("setPeople to [noor@example.org]")
        stage.type("Keys", into: "Subject")
        stage.assertAsked("setSubject K", "setSubject Ke", "setSubject Key", "setSubject Keys")
        stage.editor?.becomeFirstResponder()
        stage.type("Hi")
        stage.assertAsked("setText H", "setText Hi")
        stage.tap("Send")
        stage.assertAsked("send nil")
    }

    func testWhatIsTypedButNotFinishedIsSentToo() {
        let stage = show(writing())
        stage.type("lee@example.org")
        stage.tap("Send")
        stage.assertAsked("setPeople to [lee@example.org]", "send nil")
    }

    func testSomebodyThePhoneKnowsIsSuggested() throws {
        let stage = show(writing(), answers: ["suggest": [noor, lee]])
        stage.type("n")
        try stage.snapshot("composer-suggest")
        stage.tap("noor@example.org")
        stage.assertAsked("setPeople to [Noor Haddad:noor@example.org]")
        XCTAssertFalse(stage.has("lee@example.org"))
    }

    func testTheButtonsMarkTheText() throws {
        let stage = show(writing { ($0.to, $0.subject) = ([noor], "Things to bring") }, dark: false)
        stage.tap("Bold")
        stage.type("Please")
        stage.tap("Bold")
        stage.type(" bring:\n")
        stage.tap("List")
        stage.type("bread\ncheese")
        try stage.snapshot("composer-text-light")
        XCTAssertEqual(stage.core.asked.last, "setText *Please* bring:|- bread|- cheese")

        stage.editor?.selectAll(nil)
        stage.editor?.undoManager?.undo()
        stage.settle()
        XCTAssertNotEqual(stage.core.asked.last, "setText *Please* bring:|- bread|- cheese")
    }

    func testALinkIsPutIn() throws {
        let stage = show(writing { ($0.to, $0.text) = ([noor], RichText(lines: [line("see the map")])) })
        stage.editor?.selectedRange = NSRange(location: 8, length: 3)
        stage.tap("Link")
        stage.type("example.org")
        try stage.snapshot("composer-link")
        stage.tap("Save")
        stage.assertAsked("setText see the [map](https://example.org)")
    }

    func testNothingIsChangedUnderSomebodysFingers() {
        let stage = show(writing { $0.to = [noor] })
        stage.type("Hello")
        stage.view = writing { ($0.text, $0.state) = (RichText(lines: [line("Old")]), .saved) }
        XCTAssertEqual(stage.editor.map { wordsOf($0.read()) }, "Hello")
        XCTAssertTrue(stage.has("Saved as a draft"))
        stage.view = writing { ($0.text, $0.revision) = (RichText(lines: [line("From there")]), 1) }
        XCTAssertEqual(stage.editor.map { wordsOf($0.read()) }, "From there")
        stage.view = writing { ($0.id, $0.to) = ("d2", [lee]) }
        XCTAssertEqual(stage.editor.map { wordsOf($0.read()) }, "")
    }

    func testFilesAreAddedAndTakenOff() throws {
        let files = [
            ComposerFileView(key: "k1", name: "House rules.pdf", size: 248_000, kind: .pdf, isWaiting: false),
            ComposerFileView(key: "k2", name: "Garden.mov", size: 18_200_000, kind: .video, isWaiting: true),
        ]
        let stage = show(writing { ($0.to, $0.subject, $0.files) = ([noor], "Files", files) })
        try stage.snapshot("composer-files")
        stage.tap("Take House rules.pdf off")
        stage.tap("Attach")
        try stage.snapshot("composer-attach")
        stage.tap("Photos and videos")
        stage.assertAsked("detach k1", "pickPhotos")
    }

    func testAnAnswerShowsWhatItAnswers() throws {
        let below = Below(document: "On Monday Noor Haddad wrote: the keys are in the box.", isWhite: false)
        let answer = writing {
            ($0.to, $0.subject, $0.hasQuote, $0.isAnswer) = ([noor], "Re: Keys", true, true)
            $0.identities = [home, office]
        }
        let stage = show(answer, answers: ["below": below])
        try stage.snapshot("composer-answer")
        stage.tap("Leave out the message below")
        stage.assertAsked("removeQuote")
        stage.tap("sam@example.com")
        try stage.snapshot("composer-from")
        stage.tap("office@example.com")
        stage.assertAsked("setFrom office@example.com")
    }

    func testItIsSentLaterOrThrownAway() throws {
        let stage = show(writing { $0.to = [noor] })
        stage.tap("More")
        stage.tap("Send later")
        try stage.snapshot("composer-later")
        stage.tap("Tomorrow morning")
        stage.assertAsked("send \(at("2026-12-15T08:00"))")
        stage.tap("More")
        stage.tap("Throw it away")
        stage.tap("Close and keep as a draft")
        stage.assertAsked("discardDraft", "closeComposer")
    }

    func testWhatItDoubtsIsAsked() throws {
        let stage = show(writing { ($0.to, $0.doubt) = ([noor], .noFile) })
        try stage.snapshot("composer-doubt")
        stage.tap("Send it")
        stage.assertAsked("answerDoubt true")
    }

    func testTwoThatDifferAreChosenFrom() throws {
        let stage = show(
            writing { ($0.to, $0.state, $0.problem) = ([noor], .conflict, "Add somebody to send it to.") }, dark: false)
        try stage.snapshot("composer-conflict-light")
        stage.tap("Keep this one")
        stage.tap("Take the other")
        stage.assertAsked("keepMine", "takeTheirs")
        stage.view = writing { $0.state = .gone }
        stage.tap("Go on as a new one")
        stage.assertAsked("startAnew")
    }

    func testTheOtherStatesOfALetter() throws {
        try show(writing { $0.isLoading = true }).snapshot("composer-loading")
        let people = [noor, PersonView(name: "not an address", address: "not an address", initials: "N", tone: 1, isMe: false)]
        try show(writing { $0.to = people }).snapshot("composer-people")
        let text = RichText(lines: [line("one", .number), line("two", .number), line("said", .quote)])
        try show(writing { ($0.to, $0.subject, $0.text) = ([noor], "Keys", text) }, size: Stage.tablet)
            .snapshot("composer-tablet")
    }
}
