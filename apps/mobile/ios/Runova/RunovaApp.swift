import SwiftUI
import UserNotifications

@main
struct RunovaApp: App {
    @UIApplicationDelegateAdaptor(PushDelegate.self) private var push
    @StateObject private var model = AppModel()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            Root(model: model)
                .onAppear {
                    push.model = model
                    model.start()
                    push.taps.open = { [weak model] in
                        model?.openPush(
                            category: $0.category, notificationId: $0.notificationId, itemId: $0.itemId, account: $0.account)
                    }
                    model.askForNotifications()
                    Task.detached(priority: .background) { PickedMedia.tidy() }
                }
                .onChange(of: phase) { model.scene($0) }
                .onChange(of: model.view?.lock.locked == true) { if $0 { Front.closeAll() } }
                .privacyCover(phase != .active && hidesInSwitcher, color: RunovaTokens.dark.background)
        }
    }

    /// iOS has no way to refuse a screenshot, but the app switcher can show a cover instead.
    /// A Cloudflare secret on show hides the same way, and so does the whole app with a passcode set.
    /// So do the codes (E185), a code's key once shown, and a new recovery phrase.
    private var hidesInSwitcher: Bool {
        guard let view = model.view else { return false }
        return view.vault.onShow || view.cloudflare.revealedSecret != nil || view.recoveryPhrases.revealed != nil
            || view.codes.onShow || view.codes.revealed != nil || view.codes.setUp?.phrase.isEmpty == false
            || view.lock.enabled
    }
}

/// Where iOS delivers the push token and any push the user taps.
final class PushDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    weak var model: AppModel?
    @MainActor let taps = PushTaps()

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        let token = deviceToken.map { String(format: "%02x", $0) }.joined()
        Task { @MainActor in self.model?.registerPushToken(token) }
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        if let tap = PushTap(response.notification.request.content.userInfo) {
            Task { @MainActor in self.taps.tapped(tap) }
        }
        completionHandler()
    }
}

private struct Root: View {
    @ObservedObject var model: AppModel
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        RunovaTheme(dark: scheme == .dark) {
            if let view = model.view {
                AppRoot(view: view, tab: $model.tab, intents: model.intents)
            } else {
                StartingScreen()
            }
        }
    }
}
