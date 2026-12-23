import SwiftUI
import XCTest

@testable import Runova

/// The project page (E178): a project's CLIs, Git, pipelines and tasks as tabs under its name.
@MainActor
final class ProjectPageTests: XCTestCase {
    private let connected = ConnectionView(
        systemId: 1, systemName: "Sam's desk", phase: .connected, safetyCode: "483921", direct: true, error: nil)
    private let shop = fixtureProject(
        "shop", "northwind-shop", tags: ["web"], pinned: true, iconBgColor: "#2563ebff", iconColor: "#ffffffff",
        ci: ProjectCiView(state: .failed, label: "Failed"), description: "The storefront and checkout")
    private let api = fixtureProject(
        "api", "northwind-api", tags: ["api"], pinned: true, iconBgColor: "#16a34aff", iconColor: "#ffffffff",
        agentType: "codex", agentLabel: "Codex")
    private let notes = fixtureProject(
        "notes", "design-notes", hasRepository: false, iconBgColor: "#ea580cff", iconColor: "#ffffffff")

    private func item(_ id: String, _ project: String?, _ status: AgentState?) -> TerminalItem {
        TerminalItem(
            sessionId: id, title: id, projectId: project, cliId: nil, status: status, createdAt: fixedNow)
    }

    private var running: [TerminalItem] {
        [
            item("Claude", "shop", .needsInput), item("Codex", "shop", .working), item("Terminal", "shop", nil),
            item("Gemini", "api", .working), item("Loose", nil, nil),
        ]
    }

    private func view(selected: String? = "shop") -> AppView {
        fixtureView(connection: connected, projects: [shop, api, notes], selected: selected, terminals: running)
    }

    func testTabNamesGoBothWays() {
        XCTAssertEqual(projectSection(of: "project"), .clis)
        XCTAssertEqual(projectSection(of: "project/pipelines"), .pipelines)
        XCTAssertEqual(projectSection(of: "git"), .git)
        XCTAssertEqual(projectSection(of: "tasks"), .tasks)
        XCTAssertNil(projectSection(of: "clis"))
        XCTAssertEqual(projectTab(.tasks), "project/tasks")
        XCTAssertEqual(projectTab(.clis), "project")
    }

    func testTheCoreLaysOutTheTabsWithWhatIsGoingOn() {
        let page = view().projectPage

        XCTAssertEqual(page.project?.id, "shop")
        XCTAssertEqual(page.sections.map(\.section), [.clis, .git, .pipelines, .tasks])
        XCTAssertEqual(page.sections[0].badge, "3")
        XCTAssertTrue(page.sections[0].attention)
        XCTAssertEqual(page.sections[2].ci, .failed)
        XCTAssertEqual(page.activity.first { $0.projectId == "api" }?.label, "1 CLI")
    }

    func testAMissingTabFallsBackToTheClis() {
        let page = view(selected: "notes").projectPage

        XCTAssertEqual(shownSection(page.sections, .pipelines), .clis)
        XCTAssertEqual(shownSection(page.sections, .git), .git)
    }

    func testPage() throws { try renderSnapshot(view(), "project-page", tab: "project") }

    func testANewCliNeedsAnOpenProject() {
        XCTAssertTrue(view().cliList.canStart)
        XCTAssertFalse(view(selected: nil).cliList.canStart)
    }

    func testNoClisOffersANewOne() throws {
        try renderSnapshot(view(selected: "notes"), "project-page-no-clis", tab: "project")
    }

    func testNewCli() throws {
        var shown = view()
        shown.cliList.newCli = NewCliView(
            projectId: "shop", projectName: "northwind-shop", loading: false,
            choices: [
                CliChoiceView(id: "claude-code", name: "Claude Code CLI", isDefault: true),
                CliChoiceView(id: "codex-cli", name: "Codex CLI", isDefault: false),
            ], starting: nil, message: nil)
        try renderSnapshot(shown, "new-cli", tab: "project")
    }

    func testGitOnThePage() throws { try renderSnapshot(view(), "project-page-git", tab: "project/git") }

    func testSwitcher() throws {
        try renderSnapshot(
            RunovaTheme(dark: true) {
                ProjectSwitcher(page: self.view().projectPage, read: { _ in nil }, onPick: { _ in }, onClose: {})
            }, "project-switcher")
    }

    func testListSaysWhatRuns() throws {
        try renderSnapshot(view(selected: nil), "projects-activity", tab: "projects")
    }
}
