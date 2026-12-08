import SwiftUI
import XCTest

@testable import Runova

/// The same fixture and file name as `SshTest.kt`, for the comparison with Android (T031, T033).
@MainActor
final class SshTests: XCTestCase {
    private let connected = ConnectionView(
        systemId: 1, systemName: "Sam's desk", phase: .connected, safetyCode: nil, direct: true, error: nil)

    private func ssh(canAdmin: Bool = true, warning: Bool = true) -> SshGuardScreen {
        SshGuardScreen(
            serverId: "srv1", serverName: "Prod", loading: false, problem: nil, canAdmin: canAdmin,
            tiles: [
                SshTileView(label: "Last 24 hours", value: "1,214", detail: "wrong passwords"),
                SshTileView(label: "Last 7 days", value: "1,893", detail: "wrong passwords"),
                SshTileView(
                    label: "Flags an address", value: "10 in 10m",
                    detail: "Auto-block is off. An Owner can turn it on on the computer."),
            ],
            passwordsWarning: warning
                ? "sshd on Prod still accepts passwords, so any of these guesses could get in." : nil,
            notices: [],
            addresses: [
                SshAddressView(
                    address: "198.51.100.24", countLabel: "12 wrong passwords", detail: "Netherlands, last 2m ago",
                    blockedLabel: nil, canBlock: canAdmin),
                SshAddressView(
                    address: "198.51.100.25", countLabel: "1 wrong password", detail: "last 3h ago",
                    blockedLabel: "Blocked, lifted in 59m", canBlock: false),
            ],
            users: [
                SshUserView(userName: "root", countLabel: "1,200"),
                SshUserView(userName: "oracle", countLabel: "13"),
            ],
            blocks: [
                SshBlockView(
                    id: 7, address: "198.51.100.25", reason: "Guessed 11 SSH passwords",
                    detail: "Auto-block, 2h ago, port 22. Lifted in 59m.", canUnblock: canAdmin)
            ],
            empty: nil, blocksEmpty: nil,
            signIns: [
                SshSignInView(
                    user: "deploy", address: "192.0.2.77", flag: "🇧🇷", detail: "Password, Brazil, 5m ago",
                    mark: "New place", newPlace: true),
                SshSignInView(
                    user: "deploy", address: "198.51.100.24", flag: "🇳🇱", detail: "Key, Netherlands, 2h ago",
                    mark: nil, newPlace: false),
            ],
            signInsEmpty: nil)
    }

    private func view(_ screen: SshGuardScreen?) -> AppView {
        let server = ServerDetailView(
            id: "srv1", name: "Prod", loading: false, unreachable: nil, containers: [], stacks: [], problems: [],
            backup: nil)
        return fixtureView(
            connection: connected,
            deploy: DeployScreen(
                servers: [
                    DeployServerView(
                        id: "srv1", name: "Prod", host: "10.0.0.1", stateLabel: "Online", online: true, problem: nil)
                ], loading: false, server: server, logs: nil, traffic: nil, ssh: screen))
    }

    func testSshSignIns() throws {
        try renderSnapshot(view(ssh()), "deploy-ssh", tab: "deploy")
    }

    func testSshSignInsLightForAViewer() throws {
        try renderSnapshot(view(ssh(canAdmin: false, warning: false)), "deploy-ssh-viewer-light", tab: "deploy", dark: false)
    }

    func testTheServerOffersSshSignIns() throws {
        try renderSnapshot(view(nil), "deploy-server-ssh-entry", tab: "deploy")
    }
}
