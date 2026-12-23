import UIKit
import XCTest

@testable import Runova

/// Hearing the phone lock, for "Lock with the phone".
@MainActor
final class PhoneLockWatcherTests: XCTestCase {
    /// iOS's background time, handed out and taken away by the test.
    private final class FakeTime: BackgroundTime {
        var refuses = false
        var ended = 0
        var expire: (() -> Void)?

        func begin(_ expired: @escaping () -> Void) -> UIBackgroundTaskIdentifier {
            if refuses { return .invalid }
            expire = expired
            return UIBackgroundTaskIdentifier(rawValue: 7)
        }

        func end(_ task: UIBackgroundTaskIdentifier) { ended += 1 }
    }

    private let center = NotificationCenter()
    private let time = FakeTime()
    private var locks = 0

    private func watcher() -> PhoneLockWatcher {
        PhoneLockWatcher(center: center, time: time) { [weak self] in self?.locks += 1 }
    }

    private func lockPhone() {
        center.post(name: UIApplication.protectedDataWillBecomeUnavailableNotification, object: nil)
    }

    func testThePhoneLockingIsReportedAndEndsTheWatch() {
        let watcher = watcher()
        watcher.left(watching: true)
        lockPhone()

        XCTAssertEqual(locks, 1)
        XCTAssertEqual(time.ended, 1)
    }

    func testComingBackInTimeLocksNothing() {
        let watcher = watcher()
        watcher.left(watching: true)
        watcher.returned()

        XCTAssertEqual(locks, 0)
        XCTAssertEqual(time.ended, 1)
    }

    func testRunningOutOfTimeCountsAsLocked() {
        let watcher = watcher()
        watcher.left(watching: true)
        time.expire?()

        XCTAssertEqual(locks, 1, "after this the app can't see the phone lock")
        XCTAssertEqual(time.ended, 1)
    }

    func testNoBackgroundTimeAtAllCountsAsLocked() {
        time.refuses = true
        let watcher = watcher()
        watcher.left(watching: true)

        XCTAssertEqual(locks, 1)
        XCTAssertEqual(time.ended, 0)
    }

    func testNoTimeIsAskedForWhenTheChoiceIsOff() {
        let watcher = watcher()
        watcher.left(watching: false)

        XCTAssertNil(time.expire)
        XCTAssertEqual(locks, 0)
    }
}
