import XCTest

@testable import RunovaMail

/// The same cases as `WordsTest.kt` and the words of `MailboxScreenTest.kt` and `SettingsScreenTest.kt`.
final class WordsTests: XCTestCase {
    private func on(_ now: String, _ zone: String = "UTC", _ locale: String = "en_GB") -> Times {
        let moment = at(now)
        return Times(locale: Locale(identifier: locale), zone: TimeZone(identifier: zone)!) { moment }
    }

    func testAMomentIsAsShortAsItCanBe() {
        XCTAssertEqual(times.short(at("2026-12-14T09:41")), "09:41")
        XCTAssertEqual(times.short(at("2026-12-13T23:59")), "13 Dec")
        XCTAssertEqual(times.short(at("2025-12-31T12:00")), "31 Dec 2025")
        let american = on("2026-12-14T10:30", "UTC", "en_US").short(at("2026-12-14T09:41"))
        XCTAssertEqual(american.replacingOccurrences(of: "\u{202F}", with: " "), "9:41 AM")
    }

    func testTodayIsWhereThePhoneIs() {
        // Just after midnight in Amsterdam, and still the day before in UTC.
        let there = on("2026-12-13T23:30", "Europe/Amsterdam")
        XCTAssertEqual(there.group(at("2026-12-13T23:10")), "Today")
        XCTAssertEqual(there.group(at("2026-12-13T22:50")), "Yesterday")
    }

    func testMailStandsUnderWhenItCame() {
        let moments = ["2026-12-15T10:00", "2026-12-08T10:00", "2026-12-07T10:00", "2026-11-30T10:00", "2025-12-30T10:00"]
        XCTAssertEqual(
            moments.map { times.group(at($0)) }, ["Today", "This week", "This month", "November", "December 2025"])
    }

    func testMailIsSentAtTimesThatAreStillToCome() {
        XCTAssertEqual(
            times.later(),
            [
                .init(name: "This evening", at: at("2026-12-14T18:00")),
                .init(name: "Tomorrow morning", at: at("2026-12-15T08:00")),
                .init(name: "Tomorrow afternoon", at: at("2026-12-15T13:00")),
                .init(name: "Monday morning", at: at("2026-12-21T08:00")),
            ])
        // Sunday, late. Tomorrow is Monday, so that is said once.
        XCTAssertEqual(on("2026-12-13T16:00").later().map(\.name), ["Tomorrow morning", "Tomorrow afternoon"])
    }

    func testSizesAreRounded() {
        let sizes: [Int64] = [0, 999, 1000, 248_000, 3_400_000, 20_000_000, 1_200_000_000]
        XCTAssertEqual(
            sizes.map { sizeText($0).replacingOccurrences(of: ",", with: ".") },
            ["0 B", "999 B", "1 KB", "248 KB", "3.4 MB", "20 MB", "1.2 GB"])
    }

    func testOnlyAPictureOfALetterIsOne() {
        let found = FileAt("runova-mail://file/1/m2/3")
        XCTAssertEqual(found?.account, "1")
        XCTAssertEqual(found?.message, "m2")
        XCTAssertEqual(found?.index, 3)
        for bad in [
            "https://file/1/m2/3", "runova-mail://other/1/m2/3", "runova-mail://file/1/m2", "runova-mail://file/1/m2/x",
            "runova-mail://file/1/m2/3/4", "runova-mail://file", "", "runova-mail://file/1/m 2/3",
        ] {
            XCTAssertNil(FileAt(bad), bad)
        }
    }

    func testWhatSomebodyTypesAsAnAddressLeadsSomewhere() {
        XCTAssertEqual(linkOf(" example.org "), "https://example.org")
        XCTAssertEqual(linkOf("http://example.org/a?b=c"), "http://example.org/a?b=c")
        XCTAssertEqual(linkOf("mailto:kim@example.org"), "mailto:kim@example.org")
        XCTAssertEqual(linkOf("kim@example.org"), "mailto:kim@example.org")
        XCTAssertEqual(linkOf("example.org:8443/a"), "https://example.org:8443/a")
        for bad in ["", "word", "javascript:alert(1)", "https://", "two words.org", "intent://x#Intent;end", "."] {
            XCTAssertNil(linkOf(bad), bad)
        }
    }

    func testARuleIsSaidInWords() {
        let box = mailbox()
        var rule = Rule(
            id: "r", name: "Trips", fromContains: "kim", toContains: nil, subjectContains: nil, hasAttachment: true,
            moveToFolderId: "f7", addLabelId: "l1", markRead: true, star: false)
        XCTAssertEqual(
            inWords(rule, in: box), "If from has \"kim\" and it has files: move to House, label Trips, mark as read.")
        (rule.hasAttachment, rule.moveToFolderId, rule.star) = (false, "f3", true)
        XCTAssertEqual(
            inWords(rule, in: box),
            "If from has \"kim\" and it has no files: move to the trash, label Trips, mark as read, star.")
        (rule.moveToFolderId, rule.addLabelId, rule.markRead, rule.star) = (nil, "gone", false, false)
        XCTAssertEqual(inWords(rule, in: box), "If from has \"kim\" and it has no files: nothing any more.")
    }

    func testASwipeDoesWhatThePlaceAllows() {
        XCTAssertEqual(Pull.right(inboxCan, isUnread: true), .archive)
        XCTAssertEqual(Pull.left(inboxCan), .trash)
        XCTAssertEqual(Pull.right(awayCan, isUnread: true), .restore)
        XCTAssertEqual(Pull.left(awayCan), .delete)
        var can = Can(
            archive: false, trash: false, spam: false, moveAway: false, mark: true, notSpam: false, restore: false,
            delete: false)
        XCTAssertEqual(Pull.right(can, isUnread: true), .read)
        XCTAssertEqual(Pull.right(can, isUnread: false), .unread)
        XCTAssertNil(Pull.left(can))
        can.notSpam = true
        XCTAssertEqual(Pull.right(can, isUnread: false), .notSpam)
        (can.notSpam, can.mark) = (false, false)
        XCTAssertNil(Pull.right(can, isUnread: true))
    }

    func testWhatIsMeantHasTheLabelsThatAllOfThemHave() throws {
        XCTAssertNil(Meant([]))
        var both = rows[0]
        both.labels = [trips, invoices]
        both.isStarred = true
        let meant = try XCTUnwrap(Meant([both, rows[1]]))
        XCTAssertEqual(meant.threads, [both.ref, rows[1].ref])
        XCTAssertEqual(meant.labels, ["l2"])
        XCTAssertTrue(meant.isUnread)
        XCTAssertFalse(meant.isStarred)
        XCTAssertTrue(meant.isOfOneAccount)
        var other = rows[1]
        other.account = "2"
        XCTAssertEqual(Meant([both, other])?.isOfOneAccount, false)
    }

    func testTheSearchIsWrittenOnWith() {
        XCTAssertEqual(Operators.add("from:", to: ""), "from:")
        XCTAssertEqual(Operators.add("is:unread", to: " key "), "key is:unread ")
    }

    func testAPageLiesOnTheOnesAboveIt() {
        XCTAssertEqual(pages(to: nil), [])
        XCTAssertEqual(pages(to: "accounts"), ["accounts"])
        XCTAssertEqual(pages(to: "settings/rules"), ["settings", "settings/rules"])
        XCTAssertEqual(above("settings/rules"), "settings")
        XCTAssertNil(above("settings"))
    }

    func testOnlyALetterWithSomethingInItIsKept() {
        var open = composer()
        XCTAssertNil(letterToKeep(nil))
        XCTAssertNil(letterToKeep(open))
        open.state = .onPhone
        XCTAssertEqual(letterToKeep(open), ThreadRef(account: "1", thread: "d1"))
    }
}
