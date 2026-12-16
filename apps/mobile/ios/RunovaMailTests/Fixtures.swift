import Foundation

@testable import RunovaMail

// The same people, places and letters as `Fixtures.kt`.

/// `2026-12-14T09:41` in UTC.
func at(_ moment: String) -> Int64 {
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.timeZone = TimeZone(identifier: "UTC")
    formatter.dateFormat = "yyyy-MM-dd'T'HH:mm"
    return Int64((formatter.date(from: moment)?.timeIntervalSince1970 ?? 0) * 1000)
}

/// Monday, December 14, 2026, 10:30, on a phone with a 24-hour clock.
let times = Times(locale: Locale(identifier: "en_GB"), zone: TimeZone(identifier: "UTC")!) { at("2026-12-14T10:30") }

let sam = AccountView(
    id: "1", email: "sam@example.com", name: "Sam Reed", server: "mail.example.com", initials: "SR", tone: 0,
    isActive: true, isSignedOut: false, unread: 3)
let kim = AccountView(
    id: "2", email: "kim@example.com", name: "Kim Vos", server: "mail.example.com", initials: "KV", tone: 2,
    isActive: false, isSignedOut: false, unread: 5)

let trips = LabelView(id: "l1", name: "Trips", color: "teal", place: "label:l1", isActive: false)
let invoices = LabelView(id: "l2", name: "Invoices", color: "orange", place: "label:l2", isActive: false)

let inboxCan = Can(
    archive: true, trash: true, spam: true, moveAway: true, mark: true, notSpam: false, restore: false, delete: false)
let awayCan = Can(
    archive: false, trash: false, spam: false, moveAway: true, mark: true, notSpam: false, restore: true, delete: true)

/// Puts something into a copy of it.
func changed<Value>(_ value: Value, _ change: (inout Value) -> Void) -> Value {
    var value = value
    change(&value)
    return value
}

func places(_ active: String = "inbox") -> [PlaceView] {
    func place(
        _ id: String, _ kind: PlaceKind, _ title: String, _ count: UInt32 = 0, depth: UInt32 = 0, to: String? = nil
    ) -> PlaceView {
        PlaceView(id: id, kind: kind, title: title, depth: depth, count: count, isActive: id == active, moveTo: to)
    }
    return [
        place("inbox", .inbox, "Inbox", 3, to: "f1"), place("starred", .starred, "Starred"),
        place("drafts", .drafts, "Drafts", 1), place("sent", .sent, "Sent"),
        place("archive", .archive, "Archive", to: "f2"), place("spam", .spam, "Spam", 12),
        place("trash", .trash, "Trash"), place("all", .all, "All mail"),
        place("folder:f7", .folder, "House", to: "f7"), place("folder:f8", .folder, "Garden", 2, depth: 1, to: "f8"),
    ]
}

func row(
    _ thread: String, _ who: String, _ initials: String, _ tone: UInt32, _ subject: String, _ snippet: String,
    _ moment: String, _ change: (inout RowView) -> Void = { _ in }
) -> RowView {
    changed(
        RowView(
            account: "1", thread: thread, who: who, initials: initials, tone: tone, subject: subject, snippet: snippet,
            at: at(moment), count: 1, isUnread: false, isStarred: false, hasFiles: false, going: nil, labels: [],
            draft: nil, of: nil), change)
}

let rows = [
    row(
        "a", "Noor Haddad", "NH", 2, "Keys for the house in Porto",
        "Hi Sam, the keys are in the box next to the door. The code is", "2026-12-14T09:41"
    ) {
        ($0.count, $0.isUnread, $0.hasFiles, $0.labels) = (3, true, true, [trips])
    },
    row(
        "b", "Example Power", "EP", 4, "Your invoice for November",
        "The amount of 84.20 will be taken on December 21. You do not", "2026-12-14T08:02"
    ) { ($0.isUnread, $0.labels) = (true, [invoices]) },
    row("c", "me, Lee", "L", 3, "Saturday", "Shall we meet at ten? I bring the bread.", "2026-12-13T19:20") {
        ($0.count, $0.isStarred) = (2, true)
    },
    row(
        "d", "Workshop team", "WT", 5, "Notes from Thursday and what is next for the print shop in spring",
        "Thank you all for coming. Here is what we said about the", "2026-12-10T16:05"),
    row(
        "e", "City library", "CL", 0, "Two books are due", "You can extend them once more on our site.", "2026-11-30T07:00"),
]

func mailbox(
    _ shown: [RowView] = rows, place: String = "inbox", can: Can = inboxCan, _ change: (inout MailboxView) -> Void = { _ in }
) -> MailboxView {
    let all = places(place)
    let active = all.first { $0.isActive } ?? all[0]
    return changed(
        MailboxView(
            place: place, kind: active.kind, title: active.title, places: all, labels: [invoices, trips], rows: shown,
            hasMore: false, isUnreadOnly: false, can: can, isLoading: false, isRefreshing: false, isOffline: false,
            isCatchingUp: false), change)
}

func mailView(
    accounts: [AccountView] = [sam, kim], signIn: SignInView? = nil, mailbox box: MailboxView? = mailbox(),
    _ change: (inout MailView) -> Void = { _ in }
) -> MailView {
    changed(
        MailView(
            accounts: accounts, mailbox: accounts.isEmpty ? nil : box, search: nil, reader: nil, composer: nil,
            notice: nil, preferences: PreferencesView(undoSeconds: 10, loadsPictures: false, picturesFrom: []),
            push: push(), signIn: signIn), change)
}

func push(
    _ isOn: Bool = false, _ states: [PushState] = [], isBusy: Bool = false, problem: String? = nil, hasToken: Bool = true
) -> PushView {
    PushView(
        isOn: isOn, email: isOn ? "sam@runova.example" : nil, isBusy: isBusy, problem: problem, hasToken: hasToken,
        accounts: zip([sam, kim], states).map { who, state in
            PushAccountView(
                account: who.id, email: who.email, state: state,
                problem: state == .failed ? "That is too many phones." : nil)
        })
}

func newLetter(
    _ thread: String = "a", _ sender: String = "Noor Haddad", _ subject: String = "Keys for the house"
) -> NewLetter {
    NewLetter(
        account: "1", thread: thread, message: "m-\(thread)", sender: sender, address: "noor@example.org", initials: "NH",
        tone: 2, subject: subject, preview: "They are in the box.", at: at("2026-12-14T09:41"))
}

func news(_ letters: NewLetter..., more: UInt32 = 0, isOnlyAccount: Bool = true, hasAnswer: Bool = true) -> News {
    News(
        account: "1", email: "sam@example.com", isOnlyAccount: isOnlyAccount, hasAnswer: hasAnswer, letters: letters,
        more: more, badge: 3)
}

func signIn(
    _ step: SignInStep, server: String = "mail.example.com", busy: Bool = false, problem: String? = nil,
    canCancel: Bool = false
) -> SignInView {
    SignInView(
        step: step, email: step == .email ? "" : "sam@example.com", server: server, busy: busy, problem: problem,
        canCancel: canCancel)
}

let me = PersonView(name: "Sam Reed", address: "sam@example.com", initials: "SR", tone: 0, isMe: true)
let noor = PersonView(name: "Noor Haddad", address: "noor@example.org", initials: "NH", tone: 2, isMe: false)
let lee = PersonView(name: "Lee", address: "lee@example.org", initials: "L", tone: 3, isMe: false)

func card(
    _ id: String, _ from: PersonView, _ snippet: String, _ moment: String, opens: Bool = false,
    _ change: (inout CardView) -> Void = { _ in }
) -> CardView {
    changed(
        CardView(
            id: id, from: from, to: from.isMe ? "Noor" : "me, Lee", snippet: snippet, at: at(moment), isRead: true,
            isStarred: false, going: nil, sendAt: nil, problem: nil, hasFiles: false, opens: opens), change)
}

let keys = card("m2", noor, "Hi Sam, the keys are in the box next to the door.", "2026-12-14T09:41", opens: true) {
    $0.hasFiles = true
}

func reader(
    _ letters: [CardView] = [card("m1", me, "Hello Noor, where do we find the keys?", "2026-12-12T18:00"), keys],
    can: Can = inboxCan, _ change: (inout ReaderView) -> Void = { _ in }
) -> ReaderView {
    changed(
        ReaderView(
            account: "1", thread: "a", subject: "Keys for the house in Porto", labels: [trips], isStarred: false,
            letters: letters, elsewhere: 0, answers: "m2", can: can, isLoading: false, problem: nil, newer: nil, older: "b"),
        change)
}

let pdf = FileView(index: 0, name: "House rules.pdf", contentType: "application/pdf", size: 248_000, kind: .pdf)
let picture = FileView(
    index: 1, name: "The door, seen from the street.jpg", contentType: "image/jpeg", size: 3_400_000, kind: .image)

func letter(_ change: (inout LetterView) -> Void = { _ in }) -> LetterView {
    changed(
        LetterView(
            id: "m2", subject: "Keys for the house in Porto", from: noor, to: [me, lee], cc: [], bcc: [], replyTo: [],
            sentAt: at("2026-12-14T09:41"), document: "Hi Sam, the keys are in the box next to the door.", isWhite: false,
            hasHiddenPictures: false, warning: nil, files: [], failures: [], isDelivered: false), change)
}

func plain(_ text: String) -> Run {
    Run(text: text, bold: false, italic: false, underline: false, strike: false, link: nil)
}

func line(_ text: String, _ kind: LineKind = .plain) -> Line {
    Line(kind: kind, runs: text.isEmpty ? [] : [plain(text)])
}

let home = IdentityView(
    id: "i1", address: "sam@example.com", name: "Sam Reed", isDefault: true, signature: RichText(lines: [line("Sam")]),
    hasKept: false)
let office = IdentityView(
    id: "i2", address: "office@example.com", name: "The office", isDefault: false, signature: RichText(lines: []),
    hasKept: true)

func composer(_ change: (inout ComposerView) -> Void = { _ in }) -> ComposerView {
    changed(
        ComposerView(
            account: "1", id: "d1", isLoading: false, from: "sam@example.com", identities: [home], to: [], cc: [], bcc: [],
            subject: "", text: RichText(lines: [line("")]), revision: 0, hasKept: false, hasQuote: false, files: [],
            takesFilesAlong: false, isAnswer: false, state: .new, problem: nil, doubt: nil), change)
}

/// Text with its marks as signs: `- one`, `*bold*`, `_slanted_`, `~underlined~`, `=struck=`, `[words](link)`.
func wordsOf(_ text: RichText) -> String {
    text.lines.map { line in
        let lead: String
        switch line.kind {
        case .plain: lead = ""
        case .bullet: lead = "- "
        case .number: lead = "1. "
        case .quote: lead = "> "
        }
        return lead
            + line.runs.map { run in
                var words = run.text
                if run.bold { words = "*\(words)*" }
                if run.italic { words = "_\(words)_" }
                if run.underline { words = "~\(words)~" }
                if run.strike { words = "=\(words)=" }
                return run.link.map { "[\(words)](\($0))" } ?? words
            }.joined()
    }.joined(separator: "|")
}
