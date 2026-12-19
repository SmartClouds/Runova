import SwiftUI
import UIKit
import XCTest

@testable import Runova

/// The Projects screen: pinned first, search, agents, the archive and a project's menu.
@MainActor
final class ProjectsTests: XCTestCase {
    private let connected = ConnectionView(
        systemId: 1, systemName: "Sam's desk", phase: .connected, safetyCode: "483921", direct: true, error: nil)

    private let shop = fixtureProject(
        "shop", "northwind-shop", tags: ["web"], pinned: true, iconBgColor: "#2563eb", iconColor: "#ffffff",
        ci: ProjectCiView(state: .success, label: "Passing"), description: "The storefront and checkout", icon: "bag")
    private let api = fixtureProject(
        "api", "northwind-api", tags: ["api"], pinned: true, iconBgColor: "#16a34a", iconColor: "#ffffff",
        ci: ProjectCiView(state: .failed, label: "Failed"), description: "Orders, stock and payments",
        agentType: "codex", agentLabel: "Codex")
    private let site = fixtureProject(
        "site", "marketing-site", tags: ["web"], iconBgColor: "#db2777", iconColor: "#ffffff",
        description: "Landing pages and the blog")
    private let infra = fixtureProject(
        "infra", "infra", tags: ["ops"], agentType: "gemini", agentLabel: "Gemini CLI")
    private let notes = fixtureProject(
        "notes", "design-notes", hasRepository: false, iconBgColor: "#ea580c", iconColor: "#ffffff",
        agentType: "generic", agentLabel: "Generic")
    private let spring = fixtureProject(
        "spring", "spring-campaign", tags: ["web"], iconBgColor: "#0891b2", iconColor: "#ffffff",
        description: "Last spring's sale pages", archived: true)
    private let legacy = fixtureProject(
        "legacy", "legacy-admin", tags: ["php"], agentType: "generic", agentLabel: "Generic", archived: true)

    private var active: [ProjectView] { [shop, api, site, infra, notes] }
    private var archive: [ProjectView] { [spring, legacy] }

    private func agents(chosen: String? = nil) -> [ProjectAgentView] {
        [
            ("claude-code", "Claude Code", 2), ("gemini", "Gemini CLI", 1), ("codex", "Codex", 1),
            ("generic", "Generic", 1),
        ].map {
            ProjectAgentView(agentType: $0.0, label: $0.1, count: UInt32($0.2), chosen: $0.0 == chosen)
        }
    }

    /// A small picture, as a project's own icon arrives from the core.
    private let bag: Data = {
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: 48, height: 48))
        let image = renderer.image { context in
            UIColor.white.setFill()
            UIBezierPath(roundedRect: CGRect(x: 10, y: 18, width: 28, height: 24), cornerRadius: 5).fill()
            UIColor.white.setStroke()
            let handle = UIBezierPath(ovalIn: CGRect(x: 16, y: 10, width: 16, height: 16))
            handle.lineWidth = 4
            handle.stroke()
            _ = context
        }
        return image.pngData()!
    }()

    private func view(
        showArchived: Bool = false, agent: String? = nil, query: String = "", noMatch: String? = nil,
        moving: [String] = []
    ) -> AppView {
        fixtureView(
            connection: connected, projects: active, archivedProjects: archive,
            projectList: fixtureProjectList(
                active, archived: archive, showArchived: showArchived, query: query,
                agents: showArchived ? [] : agents(chosen: agent), agent: agent, noMatch: noMatch, moving: moving))
    }

    private var intents: AppIntents {
        var intents = AppIntents()
        let picture = self.bag
        intents.projects.icon = { $0 == "bag" ? picture : nil }
        return intents
    }

    func testList() throws {
        try renderSnapshot(view(), "projects-list", tab: "projects", intents: intents)
    }

    func testListLight() throws {
        try renderSnapshot(view(), "projects-list-light", tab: "projects", dark: false, intents: intents)
    }

    func testAgent() throws {
        try renderSnapshot(view(agent: "codex"), "projects-agent", tab: "projects", intents: intents)
    }

    func testArchive() throws {
        try renderSnapshot(view(showArchived: true), "projects-archive", tab: "projects", intents: intents)
    }

    func testNoMatch() throws {
        try renderSnapshot(
            view(query: "billing", noMatch: "Nothing matches \u{201c}billing\u{201d}."), "projects-no-match",
            tab: "projects", intents: intents)
    }

    func testMenu() throws {
        let screen = RunovaTheme(dark: true) {
            ProjectsScreen(view: view(), intents: intents, tab: .constant("projects"), menu: "site")
        }
        try renderSnapshot(screen, "projects-menu")
    }

    func testMoving() throws {
        try renderSnapshot(view(moving: ["site"]), "projects-moving", tab: "projects", intents: intents)
    }

    func testColoursComeFromTheDesktopsHex() {
        XCTAssertNotNil(projectColor("#2563eb"))
        XCTAssertNil(projectColor("2563eb"))
        XCTAssertNil(projectColor("#25"))
        XCTAssertNil(projectColor("#zzzzzz"))
        XCTAssertNil(projectColor(nil))
    }
}
