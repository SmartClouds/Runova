import XCTest

@testable import RunovaMail

/// The same cases as `AppLockTest.kt`.
@MainActor
final class AppLockTests: XCTestCase {
    private var now: TimeInterval = 5
    private var settings = UserDefaults.standard
    private let suite = "AppLockTests"

    override func setUp() async throws {
        settings = try XCTUnwrap(UserDefaults(suiteName: suite))
        settings.removePersistentDomain(forName: suite)
    }

    private func start() -> AppLock { AppLock(settings: settings, now: { self.now }) }

    private func away(_ lock: AppLock, _ seconds: TimeInterval) {
        lock.left()
        now += seconds
        lock.returned()
    }

    func testItIsOffUntilSomebodyTurnsItOn() {
        let lock = start()
        away(lock, 10 * lockAfter)

        XCTAssertEqual(lock.state, LockState())
    }

    func testTheAppStartsLocked() {
        start().turn(on: true)

        let again = start()
        XCTAssertTrue(again.isLocked)
        again.unlocked()
        XCTAssertFalse(again.isLocked)
    }

    func testItLocksAfterAMinuteAwayAndNotBefore() {
        let lock = start()
        lock.turn(on: true)
        XCTAssertFalse(lock.isLocked)

        away(lock, lockAfter - 1)
        XCTAssertFalse(lock.isLocked)

        away(lock, lockAfter)
        XCTAssertTrue(lock.isLocked)
    }

    func testLeavingTwiceCountsFromTheFirstTime() {
        let lock = start()
        lock.turn(on: true)

        lock.left()
        now += lockAfter - 1
        away(lock, 1)

        XCTAssertTrue(lock.isLocked)
    }

    func testTurningItOffUnlocksForGood() {
        let lock = start()
        lock.turn(on: true)
        lock.turn(on: false)

        XCTAssertFalse(start().isLocked)
    }

    /// An open attachment is above the lock screen, so locking has to close it.
    func testLockingClosesWhatIsOpen() {
        var closed = 0
        let lock = AppLock(settings: settings, now: { self.now }, whenLocked: { closed += 1 })
        lock.turn(on: true)

        away(lock, lockAfter - 1)
        XCTAssertEqual(closed, 0)
        away(lock, lockAfter)
        XCTAssertEqual(closed, 1)
    }
}
