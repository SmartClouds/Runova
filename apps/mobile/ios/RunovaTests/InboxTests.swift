import SwiftUI
import XCTest

@testable import Runova

/// The same samples and file names as `InboxTest.kt`, for the comparison with Android. Where a
/// notification leads is the core's, and tested there; here are the pictures and the tabs.
@MainActor
final class InboxTests: XCTestCase {
    private let computer = ConnectionView(
        systemId: 1, systemName: "CYRUS-LAPTOP", phase: .connected, safetyCode: "178214", direct: false, error: nil)

    private let agent = NotificationItemView(
        id: 3, title: "Claude Code finished in Runova", body: "", category: "agent-finished", destination: .clis,
        read: false, itemId: "p1", whenLabel: "2m ago")
    private let deploy = NotificationItemView(
        id: 1, title: "Deploy failed on prod", body: "", category: "deploys", destination: .inbox, read: false,
        itemId: nil, whenLabel: "1h ago")
    private let monitor = NotificationItemView(
        id: 2, title: "Shop is down", body: "Checked from 3 places.", category: "monitors", destination: .monitors,
        read: true, itemId: nil, whenLabel: "3d ago")

    /// One that has just come in, as a banner shows it.
    private let outage = NotificationItemView(
        id: 4, title: "Shop is down", body: "Checked from 3 places. The last answer was a 502.",
        category: "monitors", destination: .monitors, read: false, itemId: nil, whenLabel: "just now")

    private func inbox(unread: UInt32 = 2, banner: NotificationItemView? = nil) -> NotificationsScreen {
        NotificationsScreen(
            items: [agent, deploy, monitor], unread: unread, loading: false, preferences: [], settingsOpen: false,
            banner: banner)
    }

    func testABannerSaysWhatHappenedWhenAndWhereItGoes() throws {
        try renderSnapshot(fixtureView(notifications: inbox(banner: outage)), "inbox-banner")
    }

    func testABannerGoesWhenPushedUpOrFlungUp() {
        XCTAssertTrue(bannerFlickedAway(translation: -60, predicted: -60))
        XCTAssertTrue(bannerFlickedAway(translation: -20, predicted: -200))
        XCTAssertFalse(bannerFlickedAway(translation: -20, predicted: -40))
        XCTAssertFalse(bannerFlickedAway(translation: 10, predicted: 30))
    }

    func testTheInboxOfAComputer() throws {
        try renderSnapshot(fixtureView(connection: computer, notifications: inbox()), "inbox-computer", tab: "notifications")
        try renderSnapshot(
            fixtureView(connection: computer, notifications: inbox(unread: 0)), "inbox-computer-read",
            tab: "notifications")
    }

    func testAProjectsPageNeedsTheComputer() {
        XCTAssertEqual(tabFor(.clis, connected: true), "project")
        XCTAssertEqual(tabFor(.pipelines, connected: true), "project/pipelines")
        XCTAssertEqual(tabFor(.tasks, connected: true), "project/tasks")
        XCTAssertEqual(tabFor(.clis, connected: false), "inbox")
        XCTAssertEqual(tabFor(.tasks, connected: false), "inbox")
    }

    func testATapGoesWhereTheRowSays() {
        XCTAssertEqual(inboxLink(agent, connected: true), "Open CLIs")
        XCTAssertNil(inboxLink(agent, connected: false))
        XCTAssertEqual(inboxLink(monitor, connected: false), "Open monitors")
    }

    @MainActor
    func testATapThatStartsTheAppWaitsForIt() throws {
        let tap = try XCTUnwrap(
            PushTap(["category": "deploy", "notificationId": "42", "itemId": "prod", "account": "work"]))
        let taps = PushTaps()
        taps.tapped(tap)

        var opened: [PushTap] = []
        taps.open = { opened.append($0) }
        XCTAssertEqual(opened, [tap])
        XCTAssertEqual(tap.notificationId, 42)

        // Only once, and the next one goes straight in.
        taps.open = { opened.append($0) }
        XCTAssertEqual(opened.count, 1)
        taps.tapped(tap)
        XCTAssertEqual(opened.count, 2)
    }

    func testAPushWithoutACategoryOpensNothing() {
        XCTAssertNil(PushTap(["notificationId": "42"]))
    }
}
