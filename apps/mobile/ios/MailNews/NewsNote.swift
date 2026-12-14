import UserNotifications

/// What a notification says about new mail. The extension writes it, and the app reads it back when
/// somebody taps it.
enum NewsNote {
    enum Button: String { case reply, archive, trash, read }

    private static let category = "letter"

    /// Where in a notification it is. The push itself has an `account` too, which is the name the website knows.
    private enum Key {
        static let account = "of"
        static let letter = "letter"
    }

    /// Whoever holds a locked phone can not press one of them.
    static var buttons: UNNotificationCategory {
        func button(_ button: Button, _ title: String, _ sign: String, _ more: UNNotificationActionOptions = []) -> UNNotificationAction {
            UNNotificationAction(
                identifier: button.rawValue, title: title, options: more.union(.authenticationRequired),
                icon: UNNotificationActionIcon(systemImageName: sign))
        }
        let reply = UNTextInputNotificationAction(
            identifier: Button.reply.rawValue, title: "Reply", options: .authenticationRequired,
            icon: UNNotificationActionIcon(systemImageName: "arrowshape.turn.up.left"), textInputButtonTitle: "Send",
            textInputPlaceholder: "Write an answer")
        return UNNotificationCategory(
            identifier: category,
            actions: [
                reply, button(.archive, "Archive", "archivebox"), button(.trash, "Trash", "trash", .destructive),
                button(.read, "Mark as read", "envelope.open"),
            ],
            intentIdentifiers: [], hiddenPreviewsBodyPlaceholder: "New mail", options: [])
    }

    /// Puts `news` into a push. Without any, the phone does not know the account, and the push stays as it is.
    static func write(_ news: News?, isLocked: Bool, into content: UNMutableNotificationContent) {
        guard let news else { return }
        content.threadIdentifier = news.account
        content.userInfo[Key.account] = news.account
        content.title = "New mail"
        content.body = news.email
        guard news.hasAnswer else { return }
        content.badge = NSNumber(value: news.badge)
        guard let first = news.letters.first else {
            // iOS shows one for every push, also for mail that was read somewhere else meanwhile.
            content.title = news.email
            content.body = "You have seen all of your mail."
            content.sound = nil
            content.interruptionLevel = .passive
            return
        }
        if isLocked { return }
        // A push is one notification, so what came together is told together.
        let count = news.letters.count + Int(news.more)
        guard count == 1 else {
            content.title = "\(count) new conversations"
            if !news.isOnlyAccount { content.subtitle = news.email }
            let lines = news.letters.map { "\($0.sender): \(subject(of: $0))" }
            content.body = (lines + (news.more > 0 ? ["And \(news.more) more"] : [])).joined(separator: "\n")
            return
        }
        content.title = news.isOnlyAccount ? first.sender : "\(first.sender) to \(news.email)"
        content.subtitle = subject(of: first)
        // iOS shows the push as it came when there are no words in it.
        content.body = first.preview.isEmpty ? "No text" : first.preview
        content.categoryIdentifier = category
        content.userInfo[Key.letter] = packed(first)
    }

    /// Says what came of a button, where the letter was.
    static func word(_ title: String, _ body: String, about one: NewLetter) -> UNNotificationRequest {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = .default
        content.threadIdentifier = one.account
        content.userInfo = [Key.account: one.account, Key.letter: packed(one)]
        return UNNotificationRequest(identifier: "\(one.account)/\(one.thread)", content: content, trigger: nil)
    }

    static func account(in info: [AnyHashable: Any]) -> String? { info[Key.account] as? String }

    static func letter(in info: [AnyHashable: Any]) -> NewLetter? {
        guard let owner = account(in: info), let said = info[Key.letter] as? [String: Any] else { return nil }
        func text(_ name: String) -> String { said[name] as? String ?? "" }
        let one = NewLetter(
            account: owner, thread: text("thread"), message: text("message"), sender: text("sender"),
            address: text("address"), initials: text("initials"), tone: UInt32(clamping: said["tone"] as? Int ?? 0),
            subject: text("subject"), preview: text("preview"), at: Int64(said["at"] as? Int ?? 0))
        return one.thread.isEmpty || one.message.isEmpty ? nil : one
    }

    private static func packed(_ one: NewLetter) -> [String: Any] {
        [
            "thread": one.thread, "message": one.message, "sender": one.sender, "address": one.address,
            "initials": one.initials, "tone": Int(one.tone), "subject": one.subject, "preview": one.preview,
            "at": Int(one.at),
        ]
    }

    private static func subject(of one: NewLetter) -> String {
        one.subject.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "No subject" : one.subject
    }
}
