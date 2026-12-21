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
                    model.askForNotifications()
                }
                .onChange(of: phase) { model.scene($0) }
                .overlay {
                    // iOS has no way to refuse a screenshot, but the app switcher can show this instead.
                    // A Cloudflare secret on show hides the same way, and so does the whole app with a passcode set.
                    // So do the codes (E185), a code's key once shown, and a new recovery phrase.
                    if phase != .active
                        && (model.view?.vault.onShow == true || model.view?.cloudflare.revealedSecret != nil
                            || model.view?.recoveryPhrases.revealed != nil
                            || model.view?.codes.onShow == true || model.view?.codes.revealed != nil
                            || model.view?.codes.setUp?.phrase.isEmpty == false
                            || model.view?.lock.enabled == true)
                    {
                        RunovaTokens.dark.background.ignoresSafeArea()
                    }
                }
        }
    }
}

/// Where iOS delivers the push token and any push the user taps.
final class PushDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    weak var model: AppModel?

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
        let info = response.notification.request.content.userInfo
        if let category = info["category"] as? String {
            let id = (info["notificationId"] as? String).flatMap(Int64.init) ?? (info["notificationId"] as? Int64)
            let item = info["itemId"] as? String
            // The tag of the account the push came for, when the phone holds more than one (E118).
            let account = info["account"] as? String
            Task { @MainActor in
                self.model?.openPush(category: category, notificationId: id, itemId: item, account: account)
            }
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
