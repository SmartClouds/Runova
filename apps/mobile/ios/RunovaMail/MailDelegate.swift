import Combine
import UIKit
import UserNotifications

/// What there is to say about a button that did not do all of what it says.
struct NewsWord: Equatable {
    let title: String
    let body: String
}

/// Does what a button of a notification says. Nil when there is nothing more to say about it.
@MainActor
func press(_ button: NewsNote.Button, _ words: String?, _ letter: NewLetter, core: any MailCoreProtocol) async -> NewsWord? {
    switch button {
    case .reply:
        let words = words?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return words.isEmpty ? nil : await answer(words, letter, core)
    case .archive: return await act(.archive, letter, core, failed: "It was not archived")
    case .trash: return await act(.trash, letter, core, failed: "It was not moved to the trash")
    case .read: return await act(.read, letter, core, failed: "It was not marked as read")
    }
}

@MainActor
private func act(_ action: Action, _ letter: NewLetter, _ core: any MailCoreProtocol, failed: String) async -> NewsWord? {
    do {
        try await core.actOnNews(letter: letter, action: action)
        return nil
    } catch {
        return NewsWord(title: failed, body: reason(error))
    }
}

@MainActor
private func answer(_ words: String, _ letter: NewLetter, _ core: any MailCoreProtocol) async -> NewsWord? {
    do {
        switch try await core.replyToNews(letter: letter, text: words) {
        case .sent: return nil
        case .waiting:
            return NewsWord(
                title: "Your answer goes out when there is a connection", body: "To \(letter.sender)\n\n\(words)")
        case .draft:
            return NewsWord(
                title: "Your answer is in your drafts",
                body: "Your mail server could not be reached. Open it to send it.\n\n\(words)")
        }
    } catch {
        // What somebody wrote is not lost with it.
        return NewsWord(title: "It was not sent", body: "\(reason(error))\n\n\(words)")
    }
}

private func reason(_ error: Error) -> String {
    if case let MailError.Refused(text, _, _) = error { return text }
    return "Something went wrong. Open the app and try it again."
}

/// What iOS tells the app itself, also while no screen of it is open: a button of a notification was pressed,
/// or Apple has an address for this phone. So it owns what every screen shares.
final class MailDelegate: NSObject, UIApplicationDelegate {
    let model = MailModel()
    let lock = AppLock()
    private var watching: Set<AnyCancellable> = []

    func application(
        _ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        center.setNotificationCategories([NewsNote.buttons])
        // Turned on here, or on before: the address Apple gives this phone may be another one now.
        model.$view.compactMap { $0?.push.isOn }.removeDuplicates()
            .sink { isOn in
                if isOn {
                    application.registerForRemoteNotifications()
                } else if application.isRegisteredForRemoteNotifications {
                    application.unregisterForRemoteNotifications()
                }
            }
            .store(in: &watching)
        model.$view.compactMap { $0?.accounts.reduce(0) { $0 + Int($1.unread) } }.removeDuplicates()
            .sink { center.setBadgeCount($0) }
            .store(in: &watching)
        model.start()
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        model.core?.pushToken(token: deviceToken.map { String(format: "%02x", $0) }.joined())
    }

    /// Nil for a tap on the notification itself, which opens what it is about.
    private func did(_ button: NewsNote.Button?, _ words: String?, _ info: [AnyHashable: Any]) async {
        guard let core = model.core else { return }
        let letter = NewsNote.letter(in: info)
        if let button {
            guard let letter, let word = await press(button, words, letter, core: core) else { return }
            try? await UNUserNotificationCenter.current().add(NewsNote.word(word.title, word.body, about: letter))
        } else if let account = NewsNote.account(in: info) {
            model.open(account: account, thread: letter?.thread)
        }
    }
}

extension MailDelegate: UNUserNotificationCenterDelegate {
    func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let button = NewsNote.Button(rawValue: response.actionIdentifier)
        guard button != nil || response.actionIdentifier == UNNotificationDefaultActionIdentifier else {
            return completionHandler()
        }
        let words = (response as? UNTextInputNotificationResponse)?.userText
        let info = response.notification.request.content.userInfo
        Task { @MainActor in
            await self.did(button, words, info)
            completionHandler()
        }
    }

    /// The app is open. The mail of the account on the screen is there already.
    func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        let account = NewsNote.account(in: notification.request.content.userInfo)
        Task { @MainActor in
            let isOnScreen = account != nil && self.model.view?.accounts.first(where: \.isActive)?.id == account
            completionHandler(isOnScreen ? [] : [.banner, .list, .sound])
        }
    }
}
