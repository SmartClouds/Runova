import SwiftUI

@main
struct RunovaMailApp: App {
    @StateObject private var model = MailModel()
    @StateObject private var lock = AppLock()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            Root(model: model, lock: lock)
                .onAppear { model.start() }
                .onChange(of: phase) { phase in
                    switch phase {
                    case .active:
                        lock.returned()
                        model.resume()
                    case .background:
                        lock.left()
                        model.pause()
                    default: break
                    }
                }
                .overlay {
                    // What the app switcher shows of a locked app.
                    if phase != .active && lock.isOn { Cover() }
                }
        }
    }
}

private struct Root: View {
    @ObservedObject var model: MailModel
    @ObservedObject var lock: AppLock
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        RunovaTheme(dark: scheme == .dark) {
            MailRoot(view: model.view, lock: lock.state, intents: model.intents(lock: lock), version: model.version)
        }
    }
}

private struct Cover: View {
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        (scheme == .dark ? RunovaTokens.dark : RunovaTokens.light).card.ignoresSafeArea()
    }
}
