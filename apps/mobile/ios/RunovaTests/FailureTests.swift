import SwiftUI
import XCTest

@testable import Runova

/// The same cases and file names as `FailureCardTest.kt`, for the comparison with Android.
@MainActor
final class FailureTests: XCTestCase {
    private let rawDns =
        "could not reach the hub: IO error: failed to lookup address information: No address associated with hostname"
    private let rawRequest = "error sending request for url (https://runovahq.com/api/v1/remote-devices)"

    private var desk: SystemView {
        SystemView(
            id: 1, remoteId: "111222333", name: "CYRUS-LAPTOP", platform: "windows", online: true, own: true,
            canManage: true)
    }

    func testANetworkFailureIsToldInPlainWords() {
        let failure = describeFailure(message: rawDns)
        XCTAssertEqual(failure.kind, .offline)
        XCTAssertEqual(failure.title, "No connection")
        XCTAssertFalse(failure.message.contains("hub"))
    }

    func testTheCardOffersToTryAgainAndToBePutAway() throws {
        var refreshed = 0
        var dismissed = 0
        let card = FailureCard(
            message: rawDns, onDismiss: { dismissed += 1 }, onRetry: { refreshed += 1 })
        XCTAssertTrue(card.showsRetry)
        card.onRetry?()
        card.onDismiss()
        XCTAssertEqual(refreshed, 1)
        XCTAssertEqual(dismissed, 1)
    }

    func testARefusalInPlainWordsHasNoRetry() {
        let card = FailureCard(message: "That project is no longer on this computer.", onDismiss: {}, onRetry: {})
        XCTAssertFalse(card.showsRetry)
        XCTAssertEqual(card.failure.message, "That project is no longer on this computer.")
    }

    func testOfflineOnTheComputersList() throws {
        try renderSnapshot(fixtureView(systems: [desk], error: rawDns), "failure-offline")
    }

    func testOfflineBeforeAnyComputerLoads() throws {
        try renderSnapshot(fixtureView(systems: [], error: rawRequest), "failure-offline-empty")
    }

    func testOfflineInTheLightTheme() throws {
        try renderSnapshot(fixtureView(systems: [desk], error: rawDns), "failure-offline-light", dark: false)
    }

    func testServerAndGeneralCards() throws {
        try renderSnapshot(
            RunovaTheme(dark: true) {
                VStack {
                    FailureCard(message: "HTTP status server error (502 Bad Gateway)", onDismiss: {}, onRetry: {})
                    FailureCard(message: "That project is no longer on this computer.", onDismiss: {})
                    Spacer()
                }
                .padding(16)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(RunovaTokens.dark.background)
            },
            "failure-cards")
    }
}
