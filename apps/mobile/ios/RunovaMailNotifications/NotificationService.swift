import UserNotifications

/// A push says only that there is something new, and for whom. This asks the person's own mail server what it
/// is, before the phone shows it.
final class NotificationService: UNNotificationServiceExtension {
    /// One for as long as iOS keeps the extension, so two pushes at once do not tell the same letter twice.
    private static let news = try? MailNews(secure: MailKeychain())

    private let lock = NSLock()
    private var handler: ((UNNotificationContent) -> Void)?
    private var original: UNNotificationContent?

    override func didReceive(
        _ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
    ) {
        handler = contentHandler
        original = request.content
        guard let tag = request.content.userInfo["account"] as? String, let news = Self.news,
            let content = request.content.mutableCopy() as? UNMutableNotificationContent
        else { return finish(request.content) }
        Task {
            NewsNote.write(
                await news.look(tag: tag), isLocked: MailGroup.settings.bool(forKey: MailGroup.lock), into: content)
            self.finish(content)
        }
    }

    /// The server took too long, so it stays the line that came.
    override func serviceExtensionTimeWillExpire() {
        if let original { finish(original) }
    }

    /// iOS wants one answer, and the last moment may come while the server is answering.
    private func finish(_ content: UNNotificationContent) {
        lock.lock()
        let answer = handler
        handler = nil
        lock.unlock()
        answer?(content)
    }
}
