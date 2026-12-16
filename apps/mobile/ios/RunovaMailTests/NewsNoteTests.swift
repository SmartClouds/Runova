import UserNotifications
import XCTest

@testable import RunovaMail

/// What a notification says of new mail, and what its buttons do. The cases are those of `NewsBoardTest.kt`.
@MainActor
final class NewsNoteTests: XCTestCase {
    private let core = FakeCore()

    /// The push as Apple hands it over.
    private func note(_ news: News?, isLocked: Bool = false) -> UNMutableNotificationContent {
        let content = UNMutableNotificationContent()
        content.title = "Runova Mail"
        content.body = "New mail"
        content.sound = .default
        content.userInfo = ["account": "tag", "category": "mail"]
        NewsNote.write(news, isLocked: isLocked, into: content)
        return content
    }

    func testALetterSaysWhoWroteAndWhat() {
        let one = note(news(newLetter()))

        XCTAssertEqual([one.title, one.subtitle, one.body], ["Noor Haddad", "Keys for the house", "They are in the box."])
        XCTAssertEqual(one.badge, 3)
        XCTAssertEqual(one.threadIdentifier, "1")
        XCTAssertEqual(one.categoryIdentifier, NewsNote.buttons.identifier)
        // What the app needs when somebody taps it, and what came with the push.
        XCTAssertEqual(NewsNote.letter(in: one.userInfo), newLetter())
        XCTAssertEqual(one.userInfo["account"] as? String, "tag")
        XCTAssertTrue(PropertyListSerialization.propertyList(one.userInfo, isValidFor: .binary))
    }

    func testWhoseMailItIsIsSaidWhenThereAreMoreAccounts() {
        XCTAssertEqual(note(news(newLetter(), isOnlyAccount: false)).title, "Noor Haddad to sam@example.com")
        XCTAssertEqual(note(news(newLetter(), newLetter("b"), isOnlyAccount: false)).subtitle, "sam@example.com")
    }

    func testWhatHasNoWordsSaysSo() {
        let one = note(news(changed(newLetter("a", "Noor", " ")) { $0.preview = "" }))
        XCTAssertEqual([one.subtitle, one.body], ["No subject", "No text"])
    }

    func testABurstIsOneNotification() {
        let all = note(news(newLetter("b", "Lee", "Saturday"), newLetter(), more: 4))

        XCTAssertEqual(all.title, "6 new conversations")
        XCTAssertEqual(all.body, "Lee: Saturday\nNoor Haddad: Keys for the house\nAnd 4 more")
        // No button could say which of them it means.
        XCTAssertEqual(all.categoryIdentifier, "")
        XCTAssertNil(NewsNote.letter(in: all.userInfo))
        XCTAssertEqual(NewsNote.account(in: all.userInfo), "1")
    }

    func testWithoutTheServerThereIsMailAndNoMore() {
        let one = note(news(hasAnswer: false))
        XCTAssertEqual([one.title, one.body], ["New mail", "sam@example.com"])
        XCTAssertNil(one.badge)
        XCTAssertNotNil(one.sound)
    }

    func testAnAccountThatIsNotHereLeavesThePushAsItCame() {
        let one = note(nil)
        XCTAssertEqual([one.title, one.body], ["Runova Mail", "New mail"])
        XCTAssertNil(NewsNote.account(in: one.userInfo))
    }

    func testWhatWasReadElsewhereMakesNoNoise() {
        let one = note(news())
        XCTAssertEqual([one.title, one.body], ["sam@example.com", "You have seen all of your mail."])
        XCTAssertNil(one.sound)
        XCTAssertEqual(one.interruptionLevel, .passive)
        XCTAssertEqual(one.badge, 3)
    }

    func testALockedAppTellsNoWordOfIt() {
        let one = note(news(newLetter()), isLocked: true)
        XCTAssertEqual([one.title, one.subtitle, one.body], ["New mail", "", "sam@example.com"])
        XCTAssertEqual(one.categoryIdentifier, "")
        XCTAssertNil(NewsNote.letter(in: one.userInfo))
    }

    func testALockedPhonePressesNothing() {
        XCTAssertEqual(NewsNote.buttons.actions.map(\.title), ["Reply", "Archive", "Trash", "Mark as read"])
        XCTAssertTrue(NewsNote.buttons.actions.allSatisfy { $0.options.contains(.authenticationRequired) })
    }

    func testWhatIsNoLetterIsNone() {
        let strange: [[AnyHashable: Any]] = [
            [:], ["of": "1"], ["of": 1, "letter": ["thread": "a"]], ["of": "1", "letter": "a"],
            ["of": "1", "letter": ["thread": "a"]],
        ]
        for info in strange { XCTAssertNil(NewsNote.letter(in: info)) }
    }

    func testTheButtonsDoWhatTheySay() async {
        let buttons: [(NewsNote.Button, String)] = [(.archive, "archive"), (.trash, "trash"), (.read, "read")]
        for (button, action) in buttons {
            let word = await press(button, nil, newLetter(), core: core)
            XCTAssertNil(word)
            XCTAssertEqual(core.asked, ["actOnNews 1/a \(action)"])
            core.asked = []
        }
    }

    func testARefusalIsSaidWhereTheLetterWas() async throws {
        core.refuses("actOnNews", "Your mailbox is closed.")
        let word = await press(.archive, nil, newLetter(), core: core)
        XCTAssertEqual(word, NewsWord(title: "It was not archived", body: "Your mailbox is closed."))

        let said = NewsNote.word("It was not archived", "Your mailbox is closed.", about: newLetter())
        XCTAssertEqual(NewsNote.letter(in: said.content.userInfo), newLetter())
        XCTAssertEqual(said.content.categoryIdentifier, "")
    }

    func testAnAnswerIsWrittenInTheNotification() async {
        let states: [(ReplyState, String?)] = [
            (.sent, nil), (.waiting, "Your answer goes out when there is a connection"),
            (.draft, "Your answer is in your drafts"),
        ]
        for (state, title) in states {
            core.answers["replyToNews"] = state
            let word = await press(.reply, " Found them\n", newLetter(), core: core)
            XCTAssertEqual(word?.title, title)
            XCTAssertEqual(core.asked, ["replyToNews 1/a Found them"])
            core.asked = []
        }

        let nothing = await press(.reply, "   ", newLetter(), core: core)
        XCTAssertNil(nothing)
        XCTAssertEqual(core.asked, [])

        core.refuses("replyToNews", "This server can not send yet.")
        let word = await press(.reply, "Found them", newLetter(), core: core)
        XCTAssertEqual(word, NewsWord(title: "It was not sent", body: "This server can not send yet.\n\nFound them"))
    }

    /// The website's own tests keep this file: it is what Apple gets.
    func testThePushOfTheWebsiteHasWhatTheExtensionReads() throws {
        let file = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .appendingPathComponent("../../../website/api/tests/Runova.Website.Tests/Notifications/mail-push.json")
        let all = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: [String: Any]])
        let push = try XCTUnwrap(all["ios"])

        XCTAssertEqual((push["account"] as? String)?.count, 22)
        // Without it iOS does not start the extension.
        XCTAssertEqual((push["aps"] as? [String: Any])?["mutable-content"] as? Int, 1)
    }
}

final class IncomingTests: XCTestCase {
    func testALinkSaysWhatItWants() throws {
        func wanted(_ link: String) throws -> Wanted? { Wanted(try XCTUnwrap(URL(string: link))) }

        XCTAssertEqual(try wanted("mailto:noor@example.org"), .letter("mailto:noor@example.org"))
        XCTAssertEqual(try wanted("MAILTO:noor@example.org"), .letter("MAILTO:noor@example.org"))
        XCTAssertEqual(try wanted(SharedInbox.address), .shared)
        let back = "com.runovahq.mail:/auth/callback?code=a&state=b"
        XCTAssertEqual(try wanted(back), .signedIn(back))
        XCTAssertNil(try wanted("https://example.org"))
    }
}
