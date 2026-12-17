import Foundation

@testable import RunovaMail

/// Its name is not that of a method of the core, which would be found first in there.
private let usualLetter = letter()

/// Never comes, for a screen that shows what it shows while it waits.
struct Silent: Error {}

/// Stands where the core does. It writes down what it was asked, such as `openThread 1/a`, and answers with
/// what a test put into `answers` under the name of the method.
@MainActor
final class FakeCore: MailCoreProtocol {
    var asked: [String] = []
    var answers: [String: Any] = ["letter": usualLetter, "suggest": [PersonView]()]

    func refuses(_ name: String, _ text: String, slug: String = "internal") {
        answers[name] = MailError.Refused(text: text, slug: slug, fields: [:])
    }

    fileprivate nonisolated func note(_ name: String, _ given: Any?...) {
        let said = ([name] + given.map(shortly)).joined(separator: " ")
        MainActor.assumeIsolated { asked.append(said) }
    }

    /// Also writes down what is asked, unless screens ask it by themselves. Not called `answer`, which the
    /// core has too: Swift would try that one for every call and fail.
    private func stub<Value>(_ name: String, _ given: Any?..., isQuiet: Bool = false) async throws -> Value {
        if !isQuiet { asked.append(([name] + given.map(shortly)).joined(separator: " ")) }
        if let error = answers[name] as? MailError { throw error }
        if Value.self == Void.self, answers[name] == nil { return () as! Value }
        guard let value = answers[name] as? Value else {
            try await Task.sleep(nanoseconds: 60_000_000_000)
            throw Silent()
        }
        return value
    }

    nonisolated func act(action: Action, threads: [ThreadRef], folder: String?, label: String?) {
        note("act", action, threads, folder, label)
    }
    nonisolated func actOnLetter(account: String, message: String, action: Action) {
        note("actOnLetter", account, message, action)
    }
    nonisolated func answer(account: String, message: String, kind: AnswerKind) { note("answer", account, message, kind) }
    nonisolated func answerDoubt(sends: Bool) { note("answerDoubt", sends) }
    nonisolated func attach(path: String, name: String, contentType: String) { note("attach", name, contentType) }
    nonisolated func back() { note("back") }
    nonisolated func cancelSending(account: String, message: String) { note("cancelSending", account, message) }
    nonisolated func cancelSignIn() { note("cancelSignIn") }
    nonisolated func closeComposer() { note("closeComposer") }
    nonisolated func closeSearch() { note("closeSearch") }
    nonisolated func closeThread() { note("closeThread") }
    nonisolated func detach(key: String) { note("detach", key) }
    nonisolated func discardDraft() { note("discardDraft") }
    nonisolated func dismissNotice(id: UInt64) { note("dismissNotice", id) }
    nonisolated func editDraft(account: String, draft: String) { note("editDraft", account, draft) }
    nonisolated func keepMine() { note("keepMine") }
    nonisolated func loadMore() {}
    nonisolated func pushCallback(url: String) { note("pushCallback", url) }
    nonisolated func pushToken(token: String) { note("pushToken", token) }
    nonisolated func stopPush() { note("stopPush") }
    nonisolated func openPlace(place: String) { note("openPlace", place) }
    nonisolated func openThread(at: ThreadRef) { note("openThread", at) }
    nonisolated func pause() { note("pause") }
    nonisolated func refresh() { note("refresh") }
    nonisolated func removeQuote() { note("removeQuote") }
    nonisolated func resume() { note("resume") }
    nonisolated func search(text: String) { note("search", text) }
    nonisolated func send(at: Int64?) { note("send", at) }
    nonisolated func setFrom(address: String) { note("setFrom", address) }
    nonisolated func setLoadsPictures(isOn: Bool) { note("setLoadsPictures", isOn) }
    nonisolated func setPeople(field: Field, people: [PersonInput]) { note("setPeople", field, people) }
    nonisolated func setPicturesFrom(sender: String, isOn: Bool) { note("setPicturesFrom", sender, isOn) }
    nonisolated func setSubject(subject: String) { note("setSubject", subject) }
    nonisolated func setText(text: RichText) { note("setText", wordsOf(text)) }
    nonisolated func setUndoSeconds(seconds: UInt32) { note("setUndoSeconds", seconds) }
    nonisolated func showElsewhere() { note("showElsewhere") }
    nonisolated func showUnreadOnly(isOn: Bool) { note("showUnreadOnly", isOn) }
    nonisolated func signInAgain(account: String) { note("signInAgain", account) }
    nonisolated func signOut(account: String) { note("signOut", account) }
    nonisolated func startAnew() { note("startAnew") }
    nonisolated func startSignIn() { note("startSignIn") }
    nonisolated func submitCode(code: String) { note("submitCode", code) }
    nonisolated func submitEmail(email: String) { note("submitEmail", email) }
    nonisolated func submitNewPassword(password: String) { note("submitNewPassword", password) }
    nonisolated func submitPassword(password: String) { note("submitPassword", password) }
    nonisolated func submitServer(address: String) { note("submitServer", address) }
    nonisolated func switchAccount(account: String) { note("switchAccount", account) }
    nonisolated func takeTheirs() { note("takeTheirs") }
    nonisolated func undo() { note("undo") }
    nonisolated func write(to: [PersonInput], subject: String, text: String) { note("write", to, subject, text) }
    nonisolated func writeToLink(link: String) { note("writeToLink", link) }

    func news(tag: String) async -> News? { answers["news"] as? News }
    func actOnNews(letter: NewLetter, action: Action) async throws { try await stub("actOnNews", letter, action) as Void }
    func replyToNews(letter: NewLetter, text: String) async throws -> ReplyState {
        try await stub("replyToNews", letter, text)
    }
    func pushLink() async throws -> String { try await stub("pushLink") }
    func addFolder(account: String, name: String, parent: String?) async throws {
        try await stub("addFolder", account, name, parent) as Void
    }
    func below(paper: Paper) async throws -> Below { try await stub("below", isQuiet: true) }
    func changePassword(account: String, current: String, new: String) async throws {
        try await stub("changePassword", account, current, new) as Void
    }
    func confirmTwoFactor(account: String, code: String) async throws -> [String] {
        try await stub("confirmTwoFactor", account, code)
    }
    func deleteFolder(account: String, id: String) async throws { try await stub("deleteFolder", account, id) as Void }
    func deleteLabel(account: String, id: String) async throws { try await stub("deleteLabel", account, id) as Void }
    func deleteRule(account: String, id: String) async throws { try await stub("deleteRule", account, id) as Void }
    func deleteSender(account: String, id: String) async throws { try await stub("deleteSender", account, id) as Void }
    func emptyFolder(account: String, kind: String) async throws { try await stub("emptyFolder", account, kind) as Void }
    func endOtherSignIns(account: String) async throws { try await stub("endOtherSignIns", account) as Void }
    func endSignIn(account: String, id: String) async throws { try await stub("endSignIn", account, id) as Void }
    func file(account: String, message: String, index: Int32) async throws -> FileOnPhone {
        try await stub("file", account, message, index)
    }
    func identities(account: String) async throws -> [IdentityView] { try await stub("identities", isQuiet: true) }
    func letter(account: String, message: String, paper: Paper, showsPictures: Bool) async throws -> LetterView {
        let letter: LetterView = try await stub("letter", isQuiet: true)
        return showsPictures ? changed(letter) { $0.hasHiddenPictures = false } : letter
    }
    func original(account: String, message: String) async throws -> FileOnPhone {
        try await stub("original", account, message)
    }
    func profile(account: String) async throws -> Profile { try await stub("profile", isQuiet: true) }
    func renameFolder(account: String, id: String, name: String) async throws {
        try await stub("renameFolder", account, id, name) as Void
    }
    func rules(account: String) async throws -> [Rule] { try await stub("rules", isQuiet: true) }
    func saveLabel(account: String, id: String, name: String, color: String) async throws {
        try await stub("saveLabel", account, id, name, color) as Void
    }
    func saveRule(account: String, rule: Rule) async throws { try await stub("saveRule", account, rule.id, rule.name) as Void }
    func saveSender(account: String, sender: String, allow: Bool) async throws {
        try await stub("saveSender", account, sender, allow) as Void
    }
    func senders(account: String) async throws -> [Sender] { try await stub("senders", isQuiet: true) }
    func setIdentity(
        account: String, id: String, name: String, signature: RichText, keepsRest: Bool, isDefault: Bool
    ) async throws -> [IdentityView] {
        try await stub("setIdentity", account, id, name, wordsOf(signature), keepsRest, isDefault)
    }
    func setName(account: String, name: String) async throws { try await stub("setName", account, name) as Void }
    func signIns(account: String) async throws -> [SignedIn] { try await stub("signIns", isQuiet: true) }
    func startTwoFactor(account: String) async throws -> TwoFactorKey { try await stub("startTwoFactor", account) }
    func stepUp(account: String, password: String, code: String) async throws {
        try await stub("stepUp", account, password, code) as Void
    }
    func stopTwoFactor(account: String) async throws { try await stub("stopTwoFactor", account) as Void }
    func suggest(words: String) async throws -> [PersonView] { try await stub("suggest", isQuiet: true) }
}

private func shortly(_ value: Any?) -> String {
    switch value {
    case nil: return "nil"
    case let one as ThreadRef: return "\(one.account)/\(one.thread)"
    case let one as NewLetter: return "\(one.account)/\(one.thread)"
    case let one as PersonInput: return [one.name, one.address].compactMap { $0 }.joined(separator: ":")
    case let all as [ThreadRef]: return "[\(all.map(shortly).joined(separator: ","))]"
    case let all as [PersonInput]: return "[\(all.map(shortly).joined(separator: ","))]"
    case let one?: return "\(one)"
    }
}

/// The phone of a test: writes down what it was asked, next to what the core was.
@MainActor
final class FakePhone: Phone {
    private let core: FakeCore

    init(_ core: FakeCore) {
        self.core = core
    }

    func unlock() { core.note("unlock") }
    func turnLock(_ isOn: Bool) { core.note("lock", isOn) }
    func open(_ file: FileOnPhone) { core.note("open", file.name) }
    func share(_ file: FileOnPhone) { core.note("share", file.name) }
    func save(_ file: FileOnPhone) { core.note("save", file.name) }
    func openLink(_ address: String) { core.note("link", address) }
    func copy(_ text: String, isSecret: Bool) { core.note(isSecret ? "copy secret" : "copy", text) }
    func pickFiles() { core.note("pickFiles") }
    func pickPhotos() { core.note("pickPhotos") }
    func takePhoto() { core.note("takePhoto") }

    /// What the owner of the phone said, and what they say when they are asked.
    var isAllowed = true
    var allows = true

    func mayNotify() async -> Bool { isAllowed }
    func askToNotify() async -> Bool {
        core.note("askToNotify")
        isAllowed = allows
        return allows
    }
    func openNotificationSettings() { core.note("notificationSettings") }
    func signInToRunova(_ link: String) { core.note("link", link) }
}
