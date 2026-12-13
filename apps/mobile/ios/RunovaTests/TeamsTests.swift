import SwiftUI
import XCTest

@testable import Runova

/// The same samples and file names as `TeamsTest.kt` and `TeamsMoreTest.kt`, for the comparison with
/// Android (E172). What a tap leads to is the core's, and tested there; here are the pictures and the
/// little the phone decides.
@MainActor
final class TeamsTests: XCTestCase {
    private let computer = ConnectionView(
        systemId: 1, systemName: "Sam's desk", phase: .connected, safetyCode: "483921", direct: true, error: nil)

    private func draw(_ teams: TeamsScreen, _ name: String, dark: Bool = true, error: String? = nil) throws {
        try renderSnapshot(
            fixtureView(connection: computer, error: error, teams: teams), name, tab: "teams", dark: dark)
    }

    private func draw(_ sample: TeamSample, _ name: String, dark: Bool = true) throws {
        try draw(demoTeamsSample(sample: sample), name, dark: dark)
    }

    func testTheRuns() throws {
        try draw(.runs, "teams-runs")
        try draw(.runs, "teams-runs-light", dark: false)
        try draw(.empty, "teams-empty")
        try draw(.unavailable, "teams-unavailable")
        try draw(.unsent, "teams-unsent")
    }

    func testEverythingThatWaits() throws {
        try draw(.question, "teams-question")
        try draw(.question, "teams-question-light", dark: false)
        try draw(.plan, "teams-plan")
        try draw(.session, "teams-session")
        try draw(.paused, "teams-paused")
        try draw(.ready, "teams-ready")
        try draw(.refused, "teams-refused")
        try draw(.past, "teams-past")
        try draw(
            demoTeamsSample(sample: .plan), "teams-plan-changed",
            error: "The plan changed since you opened it. Look at it again.")
    }

    func testATask() throws {
        try draw(.task, "teams-task")
        try draw(.taskAsked, "teams-task-asked")
        try draw(.taskStuck, "teams-task-stuck")
        var loading = demoTeamsSample(sample: .task)
        loading.task = nil
        try draw(loading, "teams-task-loading")
    }

    func testTheLog() throws {
        try draw(.log, "teams-log")
        try draw(.log, "teams-log-light", dark: false)
        var nothing = demoTeamsSample(sample: .log)
        nothing.log?.entries = []
        nothing.log?.text = "unicorn"
        try draw(nothing, "teams-log-nothing")
    }

    func testStartingATeam() throws {
        try draw(.startGoal, "teams-start")
        try draw(.startTasks, "teams-start-tasks")
        var none = demoTeamsSample(sample: .startGoal)
        none.start?.project = nil
        none.start?.projectName = ""
        none.start?.teams = []
        none.start?.canStart = false
        try draw(none, "teams-start-no-project")
    }

    func testWhatIsOpenIsDrawnInTheOrderTheCoreLeavesIt() {
        XCTAssertNil(openTeamPage(demoTeamsSample(sample: .runs)))
        XCTAssertEqual(openTeamPage(demoTeamsSample(sample: .question)), .run)
        XCTAssertEqual(openTeamPage(demoTeamsSample(sample: .startGoal)), .start)
        XCTAssertEqual(openTeamPage(demoTeamsSample(sample: .log)), .log)
        XCTAssertEqual(openTeamPage(demoTeamsSample(sample: .task)), .task)

        var all = demoTeamsSample(sample: .task)
        all.log = demoTeamsSample(sample: .log).log
        all.start = demoTeamsSample(sample: .startGoal).start
        XCTAssertEqual(openTeamPage(all), .task)
        all.openTask = nil
        XCTAssertEqual(openTeamPage(all), .log)
        all.log = nil
        XCTAssertEqual(openTeamPage(all), .start)
        all.start = nil
        XCTAssertEqual(openTeamPage(all), .run)
    }

    func testATeamStartsOnlyWithSomethingToDo() throws {
        let goal = try XCTUnwrap(demoTeamsSample(sample: .startGoal).start)
        XCTAssertFalse(teamCanStart(goal, goal: "  ", busy: false))
        XCTAssertTrue(teamCanStart(goal, goal: "A shop", busy: false))
        XCTAssertFalse(teamCanStart(goal, goal: "A shop", busy: true))
        var tasks = try XCTUnwrap(demoTeamsSample(sample: .startTasks).start)
        XCTAssertTrue(teamCanStart(tasks, goal: "", busy: false))
        tasks.canStart = false
        XCTAssertFalse(teamCanStart(tasks, goal: "A shop", busy: false))
    }

    func testTheTimelineScrollsWhenThereIsALotOfIt() {
        XCTAssertEqual(teamTimelineWidth(times: 2, room: 240), 240)
        XCTAssertEqual(teamTimelineWidth(times: 10, room: 240), 620)
    }

    func testANotificationLeadsThereWhenAComputerIsOpen() {
        XCTAssertEqual(tabFor(.teams, connected: true), "teams")
        XCTAssertEqual(tabFor(.teams, connected: false), "inbox")
        XCTAssertEqual(notificationDestination(category: "relay", itemId: "team:r1"), .teams)
        XCTAssertEqual(notificationDestination(category: "relay", itemId: "p1"), .inbox)
    }
}
