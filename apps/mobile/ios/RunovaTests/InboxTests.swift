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

    private func inbox(unread: UInt32 = 2) -> NotificationsScreen {
        NotificationsScreen(
            items: [agent, deploy, monitor], unread: unread, loading: false, preferences: [], settingsOpen: false,
            banner: nil)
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

    func testEachRowSaysWhatItsSwipesDo() {
        XCTAssertEqual(inboxSwipes(agent, connected: true).toRight?.label, "Mark as read")
        XCTAssertEqual(inboxSwipes(agent, connected: true).toLeft?.label, "Open CLIs")
        XCTAssertNil(inboxSwipes(agent, connected: false).toLeft)
        XCTAssertNil(inboxSwipes(monitor, connected: false).toRight)
        XCTAssertEqual(inboxSwipes(monitor, connected: false).toLeft?.label, "Open monitors")
    }
}
