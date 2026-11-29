import SwiftUI
import XCTest

@testable import Runova

/// The same fixtures and file names as `ScreensTest.kt`, for the comparison with Android.
@MainActor
final class ScreensTests: XCTestCase {
    private func system(_ id: Int64, _ name: String, online: Bool = true, canManage: Bool = true) -> SystemView {
        SystemView(
            id: id, remoteId: "111222333", name: name, platform: "windows", online: online, own: true,
            canManage: canManage)
    }

    private var systems: [SystemView] {
        [system(1, "Sam's desk"), system(2, "Build server", online: false), system(3, "Office PC", canManage: false)]
    }

    private func view(
        auth: AuthState = .signedIn, systems list: [SystemView]? = nil, connection: ConnectionView? = nil,
        projects: [ProjectView] = [], error: String? = nil
    ) -> AppView {
        fixtureView(
            auth: auth, systems: list ?? systems, connection: connection, projects: projects, error: error)
    }

    private func connection(_ phase: ConnectionPhase, error: String? = nil) -> ConnectionView {
        let connected = phase == .connected
        return ConnectionView(
            systemId: 1, systemName: "Sam's desk", phase: phase, safetyCode: connected ? "483921" : nil,
            direct: connected ? true : nil, error: error)
    }

    private func render(_ view: AppView, _ name: String, dark: Bool = true) throws {
        try renderSnapshot(view, name, dark: dark)
    }

    func testSignIn() throws { try render(view(auth: .signedOut, systems: []), "sign-in") }

    func testQrDigits() throws {
        try renderSnapshot(
            fixtureView(auth: .signedOut, qrSignIn: QrSignInView(matchCode: "0420")), "qr-sign-in", dark: true)
    }

    func testStudio() throws {
        let videos = [
            StudioVideoItemView(
                id: "v1", title: "Launch film", detail: "Opened 2h ago", pinned: true, missing: false, renderLabel: nil,
                renderState: nil)
        ]
        let screen = StudioScreen(loading: false, note: nil, videos: videos, composer: nil, video: nil)
        try renderSnapshot(
            fixtureView(connection: connection(.connected), studio: screen), "studio", tab: "studio")
    }

    func testIntro() throws {
        try render(fixtureView(auth: .signedOut, showIntro: true), "intro-welcome")
    }

    func testSplash() throws {
        try render(fixtureView(auth: .starting), "splash")
        try render(fixtureView(auth: .starting), "splash-light", dark: false)
    }

    func testIntroPages() throws {
        for (page, name) in [(1, "intro-computers"), (2, "intro-agents"), (3, "intro-ship"), (4, "intro-private")] {
            try renderSnapshot(IntroScreen(onDone: {}, startPage: page), name)
        }
    }

    func testSystemsDark() throws { try render(view(), "systems-dark") }

    func testDemoBanner() throws {
        try render(fixtureView(systems: systems, demo: true), "demo-banner")
    }

    func testSystemsLight() throws { try render(view(), "systems-light", dark: false) }

    func testWaitingForApproval() throws {
        try render(view(connection: connection(.waitingForApproval)), "waiting-for-approval")
    }

    func testConnectionFailed() throws {
        try render(view(connection: connection(.failed, error: "This computer is offline.")), "connection-failed")
    }

    func testProjects() throws {
        let project = ProjectView(
            id: "p1", name: "Website", tags: ["web", "astro"], pinned: true, hasRepository: true,
            iconBgColor: nil, iconColor: nil, ci: nil)
        try render(view(connection: connection(.connected), projects: [project]), "projects")
    }

    func testKeychainRoundTrip() {
        let store = KeychainStore()
        store.remove(key: "test-key")

        store.set(key: "test-key", value: "one")
        store.set(key: "test-key", value: "two")

        XCTAssertEqual(store.get(key: "test-key"), "two")
        store.remove(key: "test-key")
        XCTAssertNil(store.get(key: "test-key"))
    }
}
