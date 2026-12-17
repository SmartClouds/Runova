import SwiftUI
import XCTest

@testable import RunovaMail

/// Signing in, the list, the menu and the search. Their names and pictures are those of the Android tests.
final class ScreensTests: StageCase {
    func testSignIn() throws {
        func first(_ view: SignInView) -> MailView { mailView(accounts: [], signIn: view) }
        try show(first(signIn(.email))).snapshot("sign-in-email")
        try show(first(signIn(.password))).snapshot("sign-in-password")
        try show(
            first(signIn(.server, server: "nowhere.org", problem: "There is no Runova Mail server at nowhere.org.")),
            dark: false
        ).snapshot("sign-in-server-light")
        try show(first(signIn(.code, busy: true))).snapshot("sign-in-code-busy")
        try show(first(signIn(.newPassword))).snapshot("sign-in-new-password")
    }

    func testTheFirstStepSendsTheAddressAndTheNextOneCanBeLeft() {
        let stage = show(mailView(accounts: [], signIn: signIn(.email)))
        stage.type("sam@example.com", into: "Email address")
        stage.tap("Continue")
        stage.assertAsked("submitEmail sam@example.com")
        stage.view = mailView(accounts: [], signIn: signIn(.password))
        stage.tap("Back")
        stage.assertAsked("back")
    }

    func testTheRootGivesTheCoreAndThePhoneWhereThereWereNone() {
        // SwiftUI writes them through a key path, and Swift reads a value before it sets it. At the root there is none.
        var given = EnvironmentValues()
        let core = FakeCore()
        let phone = FakePhone(core)
        given[keyPath: \.givenCore] = core
        given[keyPath: \.givenPhone] = phone
        XCTAssertTrue((given.core as AnyObject) === core)
        XCTAssertTrue(given.phone === phone)
    }

    func testNothingBehindTheLockIsDrawn() throws {
        let stage = show(mailView(), lock: LockState(isOn: true, isLocked: true))
        try stage.snapshot("locked")
        XCTAssertFalse(stage.has("Noor Haddad"))
        stage.assertAsked("unlock")
        stage.tap("Unlock")
        stage.assertAsked("unlock")
    }

    func testTheInboxShowsWhatIsThere() throws {
        let stage = show(mailView())
        try stage.snapshot("inbox")
        stage.tap("Noor Haddad")
        stage.assertAsked("openThread 1/a")
        try show(mailView(), dark: false).snapshot("inbox-light")
    }

    func testSeveralAreSelectedAndMoved() throws {
        let stage = show(mailView())
        stage.act("Select", on: "Noor Haddad")
        stage.tap("Example Power")
        XCTAssertTrue(stage.has("2 selected"))
        try stage.snapshot("inbox-selected")
        stage.tap("More")
        try stage.snapshot("inbox-more")
        stage.tap("Move to a folder")
        try stage.snapshot("inbox-move")
        stage.tap("Garden")
        stage.assertAsked("act move [1/a,1/b] f8 nil")
        XCTAssertFalse(stage.has("2 selected"))
    }

    func testLabelsArePutOnAllThatAreSelected() throws {
        let stage = show(mailView(), dark: false)
        stage.act("Select", on: "Noor Haddad")
        stage.tap("More")
        stage.tap("Labels")
        try stage.snapshot("inbox-labels-light")
        stage.tap("Invoices")
        stage.tap("Trips")
        stage.assertAsked("act label [1/a] nil l2", "act unlabel [1/a] nil l1")
    }

    func testANewFolderIsMadeWhereItIsNeeded() throws {
        let stage = show(mailView())
        stage.act("Select", on: "Noor Haddad")
        stage.tap("More")
        stage.tap("Move to a folder")
        stage.tap("New folder")
        stage.core.refuses("addFolder", "There is a folder Trips already.")
        stage.type("Trips")
        stage.tap("Make it")
        XCTAssertTrue(stage.has("There is a folder Trips already."))
        try stage.snapshot("folder-form")
        stage.core.answers["addFolder"] = nil
        stage.tap("Make it")
        XCTAssertFalse(stage.has("Make it"))
        stage.assertAsked("addFolder 1 Trips nil", "addFolder 1 Trips nil")
    }

    func testUnreadMailAloneIsShownOnDemand() throws {
        let stage = show(mailView())
        stage.tap("Show unread mail only")
        stage.assertAsked("showUnreadOnly true")
        stage.view = mailView(mailbox: mailbox([]) { $0.isUnreadOnly = true })
        try stage.snapshot("inbox-all-read")
        stage.tap("Show all mail")
        stage.assertAsked("showUnreadOnly false")
    }

    func testWhatIsNotThereIsSaid() throws {
        try show(mailView(mailbox: mailbox([])), dark: false).snapshot("inbox-empty-light")
        try show(mailView(mailbox: mailbox([]) { $0.isLoading = true })).snapshot("inbox-loading")
        let stage = show(mailView(mailbox: mailbox { $0.isOffline = true }))
        try stage.snapshot("inbox-offline")
        stage.view = mailView(accounts: [changed(sam) { $0.isSignedOut = true }])
        stage.tap("Sign in")
        stage.assertAsked("signInAgain 1")
    }

    func testTheTrashIsEmptiedAfterAQuestion() throws {
        let stage = show(mailView(mailbox: mailbox(place: "trash", can: awayCan)))
        try stage.snapshot("trash")
        stage.tap("Empty")
        try stage.snapshot("trash-empty-question")
        stage.assertAsked()
        stage.tap("Delete it all")
        stage.assertAsked("emptyFolder 1 trash")
    }

    func testADraftIsWrittenOn() throws {
        let drafts = [
            row("d1", "To Noor", "N", 2, "The garden", "I was thinking that we", "2026-12-14T07:00") {
                ($0.going, $0.draft) = (.draft, "m9")
            },
            row("d2", "To Lee", "L", 3, "Tickets", "Here they are.", "2026-12-13T07:00") { $0.going = .scheduled },
            row("d3", "To Kim", "K", 1, "Photos", "From last week.", "2026-12-12T07:00") { $0.going = .failed },
        ]
        let stage = show(mailView(mailbox: mailbox(drafts, place: "drafts")))
        try stage.snapshot("drafts")
        stage.tap("The garden")
        stage.assertAsked("editDraft 1 m9")
    }

    func testWhatWasDoneCanBeTakenBack() throws {
        let notice = NoticeView(id: 4, text: "Moved to the trash.", canUndo: true, isProblem: false, seconds: 60)
        let stage = show(mailView { $0.notice = notice })
        try stage.snapshot("notice-undo")
        stage.tap("Undo")
        stage.tap("Hide")
        stage.assertAsked("undo", "dismissNotice 4")
        let problem = NoticeView(
            id: 5, text: "That did not reach your mail server. It is tried again.", canUndo: false, isProblem: true,
            seconds: 60)
        try show(mailView { $0.notice = problem }, dark: false).snapshot("notice-problem-light")
    }

    func testANoticeGoesWhenItsTimeIsUp() {
        let stage = show(mailView { $0.notice = .init(id: 4, text: "Done.", canUndo: true, isProblem: false, seconds: 1) })
        stage.settle(1)
        stage.assertAsked("dismissNotice 4")
    }

    func testTheMenuLeadsToEveryPlace() throws {
        let stage = show(mailView())
        stage.tap("Menu")
        try stage.snapshot("menu")
        XCTAssertFalse(stage.has("Noor Haddad"))
        stage.tap("Garden")
        stage.assertAsked("openPlace folder:f8")
        XCTAssertTrue(stage.has("Noor Haddad"))
    }

    func testTheMenuSwitchesAccounts() throws {
        let stage = show(mailView(), dark: false)
        stage.tap("Menu")
        stage.tap("Sam Reed")
        try stage.snapshot("menu-accounts-light")
        stage.tap("Kim Vos")
        stage.assertAsked("switchAccount 2")
    }

    func testWritingAndSearchingStartHere() {
        let stage = show(mailView())
        stage.tap("Write")
        stage.tap("Search")
        stage.assertAsked("write []  ", "search ")
    }

    func testItSearchesWhileSomebodyTypes() throws {
        func search(_ text: String, _ rows: [RowView] = [], _ change: (inout SearchView) -> Void = { _ in }) -> MailView {
            let found = changed(
                SearchView(text: text, rows: rows, hasMore: false, isSearching: false, isPhoneOnly: false), change)
            return mailView { $0.search = found }
        }
        let stage = show(search(""))
        try stage.snapshot("search")
        stage.type("ke")
        stage.assertAsked("search k", "search ke")
        stage.tap("Unread")
        stage.assertAsked("search ke is:unread ")
        stage.view = search("ke is:unread ", [rows[0]]) { $0.isSearching = true }
        stage.tap("Noor Haddad")
        stage.tap("Back")
        stage.assertAsked("openThread 1/a", "closeSearch")
        try show(search("key", [rows[0], rows[3]]) { $0.isPhoneOnly = true }, dark: false).snapshot("search-found-light")
        try show(search("zebra")).snapshot("search-nothing")
    }

    func testThereIsMoreRoomOnATablet() throws {
        let answers = ["letter": letter { $0.files = [pdf, picture] }]
        let stage = show(mailView { $0.reader = reader() }, size: Stage.tablet, answers: answers)
        try stage.snapshot("tablet")
        XCTAssertTrue(stage.has("Garden"))
        XCTAssertTrue(stage.has("Example Power"))
        XCTAssertFalse(stage.has("Menu"))
        stage.view = mailView()
        XCTAssertTrue(stage.has("Nothing open"))
        let turned = show(mailView { $0.reader = reader() }, dark: false, size: CGSize(width: 844, height: 390))
        try turned.snapshot("turned-light")
        XCTAssertTrue(turned.has("Menu"))
    }

    func testTheLogoAndTheFontsAreInTheApp() {
        for name in ["mail_logo", "mail_logo_light"] {
            XCTAssertNotNil(Bundle.main.url(forResource: name, withExtension: "png", subdirectory: "mail"))
        }
        for name in ["Inter-Regular", "JetBrainsMono-Regular", "FontAwesome7Free-Solid"] {
            XCTAssertNotNil(UIFont(name: name, size: 14), name)
        }
    }
}
