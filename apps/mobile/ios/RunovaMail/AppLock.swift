import LocalAuthentication
import SwiftUI

/// How long somebody can be in another app before the mail locks, so picking a file does not lock it.
let lockAfter: TimeInterval = 60

/// Seconds since the phone started, asleep or not. Changing the phone's clock unlocks nothing.
private func secondsRunning() -> TimeInterval {
    TimeInterval(clock_gettime_nsec_np(CLOCK_MONOTONIC)) / 1_000_000_000
}

/// Whether the app asks for the phone's own unlock before it shows anything.
@MainActor
final class AppLock: ObservableObject {
    @Published private(set) var isOn: Bool
    @Published private(set) var isLocked: Bool
    @Published private(set) var problem: String?

    private let settings: UserDefaults
    private let now: () -> TimeInterval
    private let whenLocked: @MainActor () -> Void
    private var leftAt: TimeInterval?
    private var isAsking = false

    /// `whenLocked` closes what is open above the app, such as an attachment, which the lock is not in front of.
    init(
        settings: UserDefaults = MailGroup.settings, now: @escaping () -> TimeInterval = secondsRunning,
        whenLocked: @escaping @MainActor () -> Void = { Front.closeAll() }
    ) {
        self.settings = settings
        self.now = now
        self.whenLocked = whenLocked
        isOn = settings.bool(forKey: MailGroup.lock)
        isLocked = settings.bool(forKey: MailGroup.lock)
    }

    var state: LockState { LockState(isOn: isOn, isLocked: isLocked, problem: problem) }

    func turn(on: Bool) {
        settings.set(on, forKey: MailGroup.lock)
        isOn = on
        isLocked = false
    }

    func left() {
        if leftAt == nil { leftAt = now() }
    }

    func returned() {
        guard let leftAt else { return }
        self.leftAt = nil
        if isOn && now() - leftAt >= lockAfter {
            isLocked = true
            whenLocked()
        }
    }

    func unlocked() { isLocked = false }

    func askToUnlock() {
        confirm("Unlock Runova Mail") { $0.unlocked() }
    }

    func askToTurn(on: Bool) {
        confirm(on ? "Turn on app lock" : "Turn off app lock") { $0.turn(on: on) }
    }

    /// Runs `then` once the phone says it is its owner: a face, a fingerprint or the passcode.
    private func confirm(_ reason: String, then: @escaping @MainActor (AppLock) -> Void) {
        guard !isAsking else { return }
        problem = nil
        let context = LAContext()
        var error: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else {
            // With no passcode on the phone there is nothing left to ask for.
            if isOn { then(self) } else { problem = "Set a passcode on this phone first." }
            return
        }
        isAsking = true
        context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { confirmed, _ in
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.isAsking = false
                if confirmed { then(self) }
            }
        }
    }
}
