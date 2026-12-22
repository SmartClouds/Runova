import SwiftUI
import XCTest

@testable import Runova

private let mine: Int64 = 7
private let team: Int64 = 8
/// The time every picture is drawn at, as in `AuthenticatorTest.kt`.
private let now = Date(timeIntervalSince1970: 1_800_000_000)

private func code(
    _ id: String, _ issuer: String, _ account: String, _ code: String, secondsLeft: Int64 = 12, scope: Int64 = mine,
    tint: UInt32 = 0, favorite: Bool = false, hotp: Bool = false, broken: Bool = false, digits: UInt32 = 6
) -> CodeRowView {
    CodeRowView(
        id: id, scopeId: scope, issuer: issuer, account: account, initial: String(issuer.prefix(1)).uppercased(),
        tint: tint, code: code, nextCode: hotp ? nil : "654321", hotp: hotp, period: 30,
        validUntilMs: hotp ? nil : 1_800_000_000_000 + secondsLeft * 1000, digits: digits, favorite: favorite,
        broken: broken)
}

private let github = code("a", "GitHub", "octocat", "123456", favorite: true)
private let cloudflare = code("b", "Cloudflare", "sam@example.com", "802113", secondsLeft: 4, tint: 3)
private let bank = code("c", "Bank", "sam", "449021", tint: 5, hotp: true)
private let figma = code("d", "Figma", "design@example.com", "11447602", scope: team, tint: 2, digits: 8)

private func mineGroup(_ rows: [CodeRowView] = [], state: CodeGroupState = .open, waiting: UInt32 = 0) -> CodeGroupView {
    CodeGroupView(scopeId: mine, name: "Mine", team: false, canWrite: true, state: state, waiting: waiting, rows: rows)
}

private func teamGroup(_ rows: [CodeRowView] = [], state: CodeGroupState = .open, waiting: UInt32 = 0) -> CodeGroupView {
    CodeGroupView(
        scopeId: team, name: "Design team", team: true, canWrite: true, state: state, waiting: waiting, rows: rows)
}

/// Just one code, so a sheet over it names nothing twice.
private let single = CodesScreen(onShow: true, groups: [mineGroup([github])])
private let listed = CodesScreen(
    onShow: true, groups: [mineGroup([github, cloudflare, bank]), teamGroup([figma])], syncLine: "Synced just now")

private let targets = [
    CodeTargetView(scopeId: mine, name: "Mine", team: false),
    CodeTargetView(scopeId: team, name: "Design team", team: true),
]

private let detail = CodeDetailView(
    id: "a", scopeId: mine, issuer: "GitHub", account: "octocat", place: "Mine", hotp: false, favorite: true,
    canEdit: true, moveTo: [CodeTargetView(scopeId: team, name: "Design team", team: true)], hasPassword: false)

private let words =
    "legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth title"
    .split(separator: " ").map(String.init)

/// The Codes page on iOS (E185), with the same states and file names as `AuthenticatorTest.kt` for the
/// comparison with Android. What a tap leads to is the core's, and tested there (E183); here are the
/// pictures and the little the phone decides.
@MainActor
final class CodesTests: XCTestCase {
    private let connected = ConnectionView(
        systemId: 1, systemName: "Sam's desk", phase: .connected, safetyCode: "483921", direct: true, error: nil)

    private func draw(_ codes: CodesScreen, _ name: String, dark: Bool = true) throws {
        let root = RunovaTheme(dark: dark) {
            AppRoot(view: fixtureView(codes: codes), tab: .constant("vault"), intents: AppIntents())
        }
        try renderSnapshot(root.environment(\.codeClock, now), name)
    }

    func testTheVaultTabShowsEachCodeGroupedAndReadyToRead() throws {
        try draw(listed, "codes-list")
        try draw(listed, "codes-list-light", dark: false)
    }

    func testAFarOffClockAndChangesMadeTwiceAreSaid() throws {
        var screen = listed
        screen.clockWarning = "Your phone's clock is 2 minutes off, so codes may be refused."
        screen.conflicts = [CodeConflictView(scopeId: mine, id: "a", issuer: "GitHub", theirsDeleted: false, readable: true)]
        try draw(screen, "codes-conflict")
    }

    func testWithNothingYetThePageOffersEveryWayToAdd() throws {
        let empty = CodesScreen(onShow: true, groups: [mineGroup()])
        try draw(empty, "codes-empty")
        try draw(empty, "codes-empty-light", dark: false)
    }

    func testATypedKeyHasItsOwnSheet() throws {
        let root = RunovaTheme(dark: true) {
            CodesTab(view: fixtureView(codes: single), intents: CodesIntents(), typing: true)
        }
        try renderSnapshot(root.environment(\.codeClock, now), "codes-type")
    }

    func testWhatWasReadIsCheckedAgainstTheSiteBeforeItIsSaved() throws {
        var screen = single
        screen.adding = AddCodesView(
            items: [
                AddCodeItem(issuer: "Example", account: "alice@example.com", code: "287082", hotp: false, duplicate: false),
                AddCodeItem(issuer: "GitHub", account: "octocat", code: "123456", hotp: false, duplicate: true),
            ], skipped: 1, targets: targets, target: mine)
        try draw(screen, "codes-add")
        screen.adding = AddCodesView(
            items: [
                AddCodeItem(issuer: "Example", account: "alice@example.com", code: "287082", hotp: false, duplicate: false)
            ], skipped: 0, targets: targets, target: mine)
        try draw(screen, "codes-add-light", dark: false)
    }

    func testTheCodesSheetAndItsKey() throws {
        var screen = single
        screen.detail = detail
        try draw(screen, "codes-detail")
        screen.revealed = RevealedCodeKeyView(
            id: "a", scopeId: mine, issuer: "GitHub", account: "octocat", key: "JBSW Y3DP EHPK 3PXP",
            link: "otpauth://totp/GitHub:octocat?secret=JBSWY3DPEHPK3PXP&issuer=GitHub")
        try draw(screen, "codes-key")
    }

    func testALockedGroupAsksForItsPassphrase() throws {
        try draw(
            CodesScreen(
                onShow: true,
                groups: [mineGroup(state: .needsKey, waiting: 3), teamGroup(state: .needsKey, waiting: 1)]),
            "codes-locked")
        try draw(
            CodesScreen(onShow: true, groups: [mineGroup(state: .needsKey, waiting: 3)]), "codes-locked-light",
            dark: false)
        var screen = single
        screen.unlock = UnlockCodesView(
            scopeId: mine, name: "Mine", team: false, busy: false, error: "That passphrase doesn't open these codes.")
        try draw(screen, "codes-unlock")
    }

    func testANewKeysPhraseShowsOnce() throws {
        var screen = CodesScreen(onShow: true, groups: [mineGroup(state: .noKeyYet)])
        screen.setUp = SetUpCodesView(busy: false, error: nil, phrase: words)
        try draw(screen, "codes-phrase")
    }

    func testAComputersVaultPageHasTheCodesBesideItsPasswords() throws {
        let root = RunovaTheme(dark: true) {
            DeviceShell(
                view: fixtureView(connection: self.connected, codes: listed), connection: self.connected,
                tab: .constant("vault"), intents: AppIntents(), vaultPart: 1)
        }
        try renderSnapshot(root.environment(\.codeClock, now), "codes-on-a-computer")
    }

    func testTheVaultTabSitsBetweenBoardsAndMonitors() {
        XCTAssertEqual(appTabs.map(\.id), ["systems", "boards", "vault", "monitors", "inbox", "account"])
    }

    func testACodeIsSpacedTheWayPeopleReadItOut() {
        XCTAssertEqual(spacedCode("123456"), "123 456")
        XCTAssertEqual(spacedCode("1234567"), "123 4567")
        XCTAssertEqual(spacedCode("11447602"), "1144 7602")
        XCTAssertEqual(spacedCode("12345"), "12345")
    }

    func testAPictureOfACodeIsReadOnThePhone() throws {
        let link = "otpauth://totp/Example:alice@example.com?secret=JBSWY3DPEHPK3PXP&issuer=Example"
        let picture = try XCTUnwrap(qrImage(link)?.pngData())

        XCTAssertEqual(readQrPicture(picture), link)
        XCTAssertNil(readQrPicture(Data("not a picture".utf8)))
    }

    func testTheSameTilesAsAndroid() {
        let palette = RunovaTokens.dark
        XCTAssertEqual(palette.codeTint(0), palette.primary)
        XCTAssertEqual(palette.codeTint(8), palette.primary)
        XCTAssertEqual(palette.codeTint(6), palette.warning)
    }
}
