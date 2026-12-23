import UIKit

/// The time iOS gives an app that left the screen, so tests can hand it out themselves.
@MainActor
protocol BackgroundTime {
    func begin(_ expired: @escaping () -> Void) -> UIBackgroundTaskIdentifier
    func end(_ task: UIBackgroundTaskIdentifier)
}

@MainActor
struct SystemBackgroundTime: BackgroundTime {
    func begin(_ expired: @escaping () -> Void) -> UIBackgroundTaskIdentifier {
        UIApplication.shared.beginBackgroundTask(withName: "Lock with the phone") {
            // iOS calls this on the main thread, and suspends the app soon after it returns.
            MainActor.assumeIsolated { expired() }
        }
    }

    func end(_ task: UIBackgroundTaskIdentifier) { UIApplication.shared.endBackgroundTask(task) }
}

/// Hears the phone lock, for "Lock with the phone". iOS only tells an app that is still running, so
/// this asks for background time when the app leaves the screen. Once that time is up the app is
/// suspended and would miss the lock, so running out counts as locked.
@MainActor
final class PhoneLockWatcher: NSObject {
    private let time: BackgroundTime
    private let locked: () -> Void
    private var task: UIBackgroundTaskIdentifier = .invalid

    init(center: NotificationCenter = .default, time: BackgroundTime, locked: @escaping () -> Void) {
        self.time = time
        self.locked = locked
        super.init()
        center.addObserver(
            self, selector: #selector(phoneLocked),
            name: UIApplication.protectedDataWillBecomeUnavailableNotification, object: nil)
    }

    /// The app left the screen. `watching` is whether the user wants it to lock with the phone.
    func left(watching: Bool) {
        guard watching, task == .invalid else { return }
        task = time.begin { [weak self] in self?.phoneLocked() }
        if task == .invalid { locked() }
    }

    func returned() {
        guard task != .invalid else { return }
        time.end(task)
        task = .invalid
    }

    /// The core is told first, since ending the task lets iOS suspend the app.
    @objc private func phoneLocked() {
        locked()
        returned()
    }
}
