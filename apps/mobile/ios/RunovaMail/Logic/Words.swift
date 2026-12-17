import Foundation

extension RowView {
    var ref: ThreadRef { ThreadRef(account: account, thread: thread) }
}

extension Going {
    var words: String {
        switch self {
        case .draft: return "Draft"
        case .waiting: return "Waits for a connection"
        case .scheduled: return "Scheduled"
        case .sending: return "Sending"
        case .failed: return "Not sent"
        }
    }
}

extension SaveState {
    var words: String {
        switch self {
        case .new: return "New message"
        case .waiting, .saving: return "Saving…"
        case .saved: return "Saved as a draft"
        case .onPhone: return "Saved on this phone"
        case .conflict, .gone: return "Not saved"
        }
    }
}

extension PersonView {
    /// Their name and address, or only the address when that is all there is.
    var whole: String { name == address ? address : "\(name) <\(address)>" }
}

/// What a place says while there is nothing in it.
func nothing(in box: MailboxView) -> (title: String, detail: String) {
    if box.isUnreadOnly { return ("Everything is read", "Nothing here waits for you.") }
    switch box.kind {
    case .inbox, .inboxes: return ("Your inbox is empty", "New mail appears here by itself.")
    case .starred: return ("No starred mail", "Star what you want to come back to.")
    case .drafts: return ("No drafts", "What you start writing is kept here until you send it.")
    case .sent: return ("Nothing sent yet", "What you send appears here.")
    case .archive: return ("Nothing archived", "Archive what you are done with, and it stays findable.")
    case .spam: return ("No spam", "Mail that looks like spam goes here.")
    case .trash: return ("The trash is empty", "What you throw away stays here for 30 days.")
    case .all: return ("No mail yet", "Everything you get and send appears here.")
    case .folder, .label: return ("Nothing here yet", "Open a conversation and move it here to sort it.")
    }
}

/// Conversations something is done to, and the labels that all of them have.
struct Meant: Equatable {
    let threads: [ThreadRef]
    let labels: Set<String>
    let isUnread: Bool
    let isStarred: Bool

    var account: String { threads.first?.account ?? "" }

    /// Folders and labels of one account mean nothing to the mail of another.
    var isOfOneAccount: Bool { threads.allSatisfy { $0.account == account } }

    init(threads: [ThreadRef], labels: Set<String>, isUnread: Bool, isStarred: Bool) {
        self.threads = threads
        self.labels = labels
        self.isUnread = isUnread
        self.isStarred = isStarred
    }

    init?(_ rows: [RowView]) {
        guard let first = rows.first else { return nil }
        threads = rows.map(\.ref)
        labels = rows.dropFirst().reduce(Set(first.labels.map(\.id))) { $0.intersection($1.labels.map(\.id)) }
        isUnread = rows.contains(where: \.isUnread)
        isStarred = rows.allSatisfy(\.isStarred)
    }
}

/// What a finger does that pulls a row to one side.
enum Pull: Equatable {
    case archive, notSpam, restore, read, unread, trash, delete

    /// What pulling a row to the right does where it is.
    static func right(_ can: Can, isUnread: Bool) -> Pull? {
        if can.archive { return .archive }
        if can.notSpam { return .notSpam }
        if can.restore { return .restore }
        if can.mark { return isUnread ? .read : .unread }
        return nil
    }

    static func left(_ can: Can) -> Pull? {
        if can.trash { return .trash }
        return can.delete ? .delete : nil
    }

    var action: Action {
        switch self {
        case .archive: return .archive
        case .notSpam: return .notSpam
        case .restore: return .restore
        case .read: return .read
        case .unread: return .unread
        case .trash: return .trash
        case .delete: return .delete
        }
    }

    var label: String {
        switch self {
        case .archive: return "Archive"
        case .notSpam: return "Not spam"
        case .restore: return "Put it back"
        case .read: return "Mark as read"
        case .unread: return "Mark as unread"
        case .trash: return "Move to the trash"
        case .delete: return "Delete for good"
        }
    }
}

/// What `runova-mail://file/<account>/<message>/<index>` names.
struct FileAt: Equatable {
    let account: String
    let message: String
    let index: Int32

    init?(_ address: String) {
        guard let url = Self.parsed(address), url.scheme == "runova-mail", url.host == "file" else { return nil }
        let parts = url.path.split(separator: "/", omittingEmptySubsequences: false).dropFirst()
        guard parts.count == 3, parts.allSatisfy({ !$0.isEmpty }), let index = parts.last.flatMap({ Int32($0) }) else {
            return nil
        }
        account = String(parts[parts.startIndex])
        message = String(parts[parts.startIndex + 1])
        self.index = index
    }

    /// An address as it is written. Since iOS 17 a space or another character an address may not hold is
    /// encoded for it, so `m 2` would be read as `m%202` and pass. The Android app refuses it, and so does this.
    private static func parsed(_ address: String) -> URLComponents? {
        if #available(iOS 17, *) { return URLComponents(string: address, encodingInvalidCharacters: false) }
        return URLComponents(string: address)
    }
}

/// What somebody typed as the address a link leads to. One without a beginning gets `https://`.
func linkOf(_ typed: String) -> String? {
    let text = typed.trimmingCharacters(in: .whitespacesAndNewlines)
    let bad = CharacterSet.whitespacesAndNewlines.union(.controlCharacters)
    if text.isEmpty || text.rangeOfCharacter(from: bad) != nil { return nil }
    let lower = text.lowercased()
    if ["https://", "http://", "mailto:"].contains(where: { lower.hasPrefix($0) && lower.count > $0.count }) { return text }
    let host = text.prefix { $0 != "/" }
    if host.prefix(while: { $0 != "." }).contains(":") { return nil }
    if text.contains("@") { return "mailto:" + text }
    return text.trimmingCharacters(in: CharacterSet(charactersIn: ".")).contains(".") ? "https://" + text : nil
}

/// Where a rule can put mail. A sender is blocked to send theirs to spam, and the inbox is where it is.
func targets(in box: MailboxView) -> [PlaceView] {
    box.places.filter { $0.moveTo != nil && $0.kind != .inbox }
}

func folderName(_ id: String, in box: MailboxView) -> String {
    // The one folder a rule can name that nothing is moved to by hand.
    targets(in: box).first { $0.moveTo == id }?.title ?? "the trash"
}

/// "If from has "kim" and it has files: move to Trips, mark as read."
func inWords(_ rule: Rule, in box: MailboxView) -> String {
    let conditions = [
        rule.fromContains.map { "from has \"\($0)\"" },
        rule.toContains.map { "to has \"\($0)\"" },
        rule.subjectContains.map { "subject has \"\($0)\"" },
        rule.hasAttachment.map { $0 ? "it has files" : "it has no files" },
    ].compactMap { $0 }
    let label = box.labels.first { $0.id == rule.addLabelId }
    let actions = [
        rule.moveToFolderId.map { "move to " + folderName($0, in: box) },
        label.map { "label " + $0.name },
        rule.markRead ? "mark as read" : nil,
        rule.star ? "star" : nil,
    ].compactMap { $0 }
    let does = actions.isEmpty ? "nothing any more" : actions.joined(separator: ", ")
    return "If \(conditions.joined(separator: " and ")): \(does)."
}

/// The pages of the settings that lie on each other while this one is open: `a/b` is on `a`.
func pages(to page: String?) -> [String] {
    guard let page else { return [] }
    return pages(to: above(page)) + [page]
}

/// The page under this one, or nil for the mail.
func above(_ page: String) -> String? {
    guard let slash = page.lastIndex(of: "/") else { return nil }
    return String(page[..<slash])
}

/// The letter to open again when the phone ended the app in between. One nothing was written in is not worth it.
func letterToKeep(_ open: ComposerView?) -> ThreadRef? {
    guard let open, open.state != .new else { return nil }
    return ThreadRef(account: open.account, thread: open.id)
}

/// What the search understands besides words. Those that end in a colon wait for the rest.
enum Operators {
    static let all = [
        ("From", "from:"), ("To", "to:"), ("Subject", "subject:"), ("Has files", "has:attachment"),
        ("Unread", "is:unread"), ("Starred", "is:starred"), ("After a day", "after:"), ("Before a day", "before:"),
    ]

    static func add(_ one: String, to typed: String) -> String {
        let before = typed.trimmingCharacters(in: .whitespaces)
        return (before.isEmpty ? one : before + " " + one) + (one.hasSuffix(":") ? "" : " ")
    }
}
