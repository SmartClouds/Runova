import XCTest

@testable import RunovaMail

/// The settings. Their names and pictures are those of the Android tests.
final class SettingsTests: StageCase {
    private let profile = Profile(
        email: "sam@example.com", name: "Sam Reed", hasTwoFactor: false, usedBytes: 4_200_000_000, quotaBytes: 10_000_000_000)
    private let devices = [
        SignedIn(
            id: "s1", client: "ios", name: "iPhone", createdAt: at("2026-12-01T10:00"), lastSeenAt: at("2026-12-14T10:00"),
            current: true),
        SignedIn(
            id: "s2", client: "web", name: "Firefox on Windows", createdAt: at("2026-12-01T10:00"),
            lastSeenAt: at("2026-12-13T10:00"), current: false),
    ]

    private func open(
        _ page: String? = nil, _ view: MailView = mailView(), lock: LockState = LockState(), dark: Bool = true,
        size: CGSize = Stage.phone, answers: [String: Any] = [:]
    ) -> Stage {
        let stage = show(view, lock: lock, dark: dark, size: size, answers: answers)
        stage.tap("Menu")
        stage.tap("Settings")
        if let page { stage.tap(page) }
        return stage
    }

    func testItShowsWhatCanBeSet() throws {
        let stage = open()
        try stage.snapshot("settings")
        stage.tap("App lock")
        stage.assertAsked("lock true")
        stage.tap("Sam Reed")
        XCTAssertTrue(stage.has("Kim Vos"))
        stage.tap("Back")
        XCTAssertTrue(stage.has("Addresses and signatures"))
        stage.tap("Back")
        XCTAssertTrue(stage.has("Your invoice for November"))
        let problem = LockState(problem: "Set a passcode on this phone first.")
        try open(lock: problem, dark: false).snapshot("settings-light")
    }

    func testAccounts() throws {
        let stage = show(mailView(accounts: [sam, changed(kim) { $0.isSignedOut = true }]))
        stage.tap("Accounts")
        try stage.snapshot("accounts")
        stage.tap("Kim Vos")
        stage.assertAsked("signInAgain 2")
        stage.tap("Sign out of sam@example.com")
        try stage.snapshot("accounts-sign-out-light")
        stage.assertAsked()
        stage.tap("Sign out")
        stage.assertAsked("signOut 1")
    }

    func testReadingIsSetForEveryAccount() {
        let view = mailView { $0.preferences.picturesFrom = ["noor@example.org"] }
        let stage = open("Reading and sending", view)
        stage.tap("30 seconds")
        stage.tap("Always load pictures")
        stage.tap("Ask again for noor@example.org")
        stage.assertAsked("setUndoSeconds 30", "setLoadsPictures true", "setPicturesFrom noor@example.org false")
    }

    func testNotificationsAreTurnedOnInTheBrowser() throws {
        let stage = open("Notifications", answers: ["pushLink": "https://runovahq.com/account/authorize"])
        try stage.snapshot("settings-notifications-off")

        stage.owner.allows = false
        stage.tap("Turn on")
        stage.assertAsked("askToNotify")
        XCTAssertTrue(stage.has("This phone does not let Runova Mail notify you."))
        stage.tap("Phone settings")
        stage.assertAsked("notificationSettings")

        stage.owner.allows = true
        stage.tap("Turn on")
        stage.assertAsked("askToNotify", "pushLink", "link https://runovahq.com/account/authorize")

        stage.core.refuses("pushLink", "Not now.")
        stage.tap("Turn on")
        XCTAssertTrue(stage.has("Not now."))

        stage.view = mailView { $0.push = push(isBusy: true) }
        XCTAssertTrue(stage.has("One moment…"))
    }

    func testEachAccountSaysWhetherItIsTold() throws {
        let stage = open("Notifications", mailView { $0.push = push(true, [.on, .notConnected]) })
        try stage.snapshot("settings-notifications-on")
        XCTAssertTrue(stage.has("sam@runova.example"))
        XCTAssertTrue(stage.has("You are told of new mail"))
        XCTAssertTrue(
            stage.has("Its server is not connected to Runova yet. An admin does that in the server's settings."))

        stage.view = mailView {
            $0.push = push(true, [.waiting, .failed], problem: "Runova could not be reached.", hasToken: false)
        }
        XCTAssertTrue(stage.has("Setting it up"))
        XCTAssertTrue(stage.has("That is too many phones."))
        XCTAssertTrue(stage.has("Runova could not be reached."))
        try stage.snapshot("settings-notifications-trouble")

        stage.tap("Sound and looks")
        stage.assertAsked("notificationSettings")
        stage.tap("Notifications")
        stage.assertAsked("stopPush")
    }

    func testTheOverviewSaysWhetherSomebodyIsTold() {
        XCTAssertEqual(pushLine(push(), mayNotify: true), "Off")
        XCTAssertEqual(pushLine(push(true, [.on]), mayNotify: false), "Not allowed on this phone")
        XCTAssertEqual(pushLine(push(true, [.on, .failed]), mayNotify: true), "Not on for every account")
        XCTAssertEqual(pushLine(push(true, [.on, .waiting]), mayNotify: true), "On")
    }

    func testANameIsChanged() throws {
        let stage = open("Name and space", answers: ["profile": profile])
        try stage.snapshot("settings-profile")
        stage.type(" R", into: "Others see it next to your address")
        stage.tap("Save")
        stage.assertAsked("setName 1 Sam Reed R")
    }

    func testWhatTheServerDoesNotSayIsAskedAgain() throws {
        let stage = show(mailView())
        stage.core.refuses("profile", "There is no connection to your mail server.")
        stage.tap("Menu")
        stage.tap("Settings")
        stage.tap("Name and space")
        try stage.snapshot("settings-no-answer")
        stage.core.answers["profile"] = profile
        stage.tap("Try again")
        XCTAssertTrue(stage.has("Others see it next to your address"))
    }

    func testAPasswordIsChanged() throws {
        let stage = open("Password and devices", answers: ["profile": profile, "signIns": devices])
        try stage.snapshot("settings-security")
        stage.tap("Change the password")
        stage.type("old password", into: "The one you have")
        stage.type("a longer password", into: "The new one, 12 characters or more")
        stage.core.refuses("changePassword", "This is not your password.")
        stage.tap("Change it")
        try stage.snapshot("settings-password")
        stage.core.answers["changePassword"] = nil
        stage.tap("Change it")
        let asked = "changePassword 1 old password a longer password"
        stage.assertAsked(asked, asked)
        stage.tap("Sign out Firefox on Windows")
        stage.assertAsked("endSignIn 1 s2")
    }

    func testTwoFactorIsTurnedOnAfterTheyProveWhoTheyAre() throws {
        let stage = open("Password and devices", answers: ["profile": profile, "signIns": devices])
        stage.core.refuses("startTwoFactor", "Your password is needed again.", slug: "step-up-required")
        stage.tap("Turn it on")
        try stage.snapshot("settings-proof")
        stage.core.answers["startTwoFactor"] = TwoFactorKey(key: "JBSW Y3DP EHPK 3PXP", uri: "otpauth://totp/Runova")
        stage.type("my password", into: "Password")
        stage.tap("Go on")
        stage.assertAsked("startTwoFactor 1", "stepUp 1 my password ", "startTwoFactor 1")
        try stage.snapshot("settings-two-factor-key")
        stage.tap("Copy the key")
        stage.tap("Open the app")
        stage.assertAsked("copy secret JBSW Y3DP EHPK 3PXP", "link otpauth://totp/Runova")
        stage.core.answers["confirmTwoFactor"] = ["AAAA-BBBB", "CCCC-DDDD"]
        // As a Persian keyboard types it. The core reads only 0 to 9.
        stage.type("۱۲۳۴۵۶", into: "Code")
        stage.tap("Turn on")
        try stage.snapshot("settings-recovery-codes")
        stage.tap("I have saved them")
        XCTAssertFalse(stage.has("I have saved them"))
        stage.assertAsked("confirmTwoFactor 1 123456")
    }

    func testTwoFactorIsTurnedOff() throws {
        let isOn = changed(profile) { $0.hasTwoFactor = true }
        let stage = open("Password and devices", dark: false, answers: ["profile": isOn, "signIns": devices])
        try stage.snapshot("settings-security-light")
        stage.tap("Turn it off")
        stage.assertAsked()
        stage.tap("Turn it off")
        stage.assertAsked("stopTwoFactor 1")
    }

    func testASignatureIsWritten() throws {
        let answers: [String: Any] = [
            "identities": [home, office], "setIdentity": [home, changed(office) { $0.isDefault = true }],
        ]
        let stage = open("Addresses and signatures", answers: answers)
        try stage.snapshot("settings-addresses")
        stage.tap("office@example.com")
        stage.editor?.becomeFirstResponder()
        stage.type("The office")
        stage.tap("Use it for new letters")
        try stage.snapshot("settings-signature")
        stage.tap("Save")
        stage.assertAsked("setIdentity 1 i2 The office The office true true")
        XCTAssertTrue(stage.has("The office, used for new letters"))
    }

    func testFoldersAndLabelsAreKept() throws {
        let stage = open("Folders and labels", dark: false)
        try stage.snapshot("settings-folders-light")
        stage.tap("New folder in House")
        stage.type("Kitchen")
        stage.tap("Make it")
        stage.tap("Delete House")
        stage.assertAsked("addFolder 1 Kitchen f7")
        stage.tap("Delete")
        stage.assertAsked("deleteFolder 1 f7")
        stage.tap("Change Trips")
        try stage.snapshot("settings-label-light")
        stage.tap("Save")
        stage.assertAsked("saveLabel 1 l1 Trips teal")
    }

    func testSendersAreBlockedAndTrusted() throws {
        let all = [
            Sender(id: "e1", sender: "example.net", allow: false), Sender(id: "e2", sender: "noor@example.org", allow: true),
        ]
        let stage = open("Senders", answers: ["senders": all])
        try stage.snapshot("settings-senders")
        stage.type("lee@example.org", into: "An address, or a domain for everybody there")
        stage.tap("Trust")
        stage.tap("Add")
        stage.tap("Take example.net off the list")
        stage.assertAsked("saveSender 1 lee@example.org true", "deleteSender 1 e1")
    }

    func testRulesAreMadeChangedAndDeleted() throws {
        let invoice = Rule(
            id: "r1", name: "Power", fromContains: "power", toContains: nil, subjectContains: "invoice",
            hasAttachment: true, moveToFolderId: "f7", addLabelId: "l2", markRead: true, star: false)
        let stage = open("Rules", answers: ["rules": [invoice]])
        try stage.snapshot("settings-rules")
        stage.tap("Power")
        try stage.snapshot("settings-rule")
        stage.tap("Save")
        stage.assertAsked("saveRule 1 r1 Power")
        stage.tap("Delete Power")
        stage.tap("Delete")
        stage.assertAsked("deleteRule 1 r1")
    }
}
