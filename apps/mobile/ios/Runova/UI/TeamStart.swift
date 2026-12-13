import SwiftUI

/// Whether there is something to do and somebody to do it.
func teamCanStart(_ start: TeamStartView, goal: String, busy: Bool) -> Bool {
    start.canStart && (start.fromTasks || !teamTrimmed(goal).isEmpty) && !busy
}

/// Giving a team its work: the project, what to do, who does it and how (E172).
struct TeamStartScreen: View {
    let start: TeamStartView
    let projects: [ProjectView]
    let busy: Bool
    let error: String?
    let intents: TeamIntents
    @State private var goal = ""
    @State private var choosing = false

    var body: some View {
        RunovaScreen(
            title: "Start a team", subtitle: start.projectName.isEmpty ? nil : start.projectName, onBack: intents.back
        ) {
            VStack(spacing: 0) {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 10) {
                        RunovaListRow(
                            title: start.projectName.isEmpty ? "Choose a project" : start.projectName,
                            detail: "Where the team works", icon: RunovaIcons.folder, onTap: { choosing = true })
                        if start.loading { LoadingRows() }
                        if !start.teams.isEmpty { form }
                    }
                    .padding(14)
                }
                .scrollDismissesKeyboard(.interactively)
                if let error { BoardProblemBar(text: error).padding(.horizontal, 12).padding(.vertical, 6) }
                if !start.teams.isEmpty { go }
            }
        }
        .overlay {
            if choosing {
                BoardSheet(title: "Which project", onClose: { choosing = false }) {
                    ForEach(projects, id: \.id) { project in
                        BoardMenuRow(project.name, icon: RunovaIcons.folder, picked: project.id == start.project) {
                            intents.startProject(project.id)
                            choosing = false
                        }
                    }
                }
            }
        }
    }

    private var go: some View {
        TeamWideButton(text: "Start team", icon: RunovaIcons.play, enabled: teamCanStart(start, goal: goal, busy: busy)) {
            intents.start(start.fromTasks ? nil : teamTrimmed(goal))
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
    }

    @ViewBuilder private var form: some View {
        TeamTitle(text: "The work", detail: start.fromTasks ? start.tasksLabel : "")
        HStack(spacing: 6) {
            from("A goal", tasks: false)
            from("Open tasks", tasks: true)
        }
        if !start.fromTasks {
            RunovaTextArea(value: $goal, placeholder: "What should be there when the team is done?")
        } else if start.tasks.isEmpty {
            BoardQuiet("There are no open tasks in this project. Give the team a goal instead.")
        } else {
            ForEach(start.tasks, id: \.id) { task in TeamTaskToTake(task: task) { intents.startTask(task.id) } }
        }
        TeamTitle(text: "The team")
        ForEach(start.teams, id: \.id) { team in TeamToPick(team: team) { intents.startTeam(team.id) } }
        TeamTitle(text: "How it works")
        TeamHow(start: start, intents: intents)
        ForEach(start.notes, id: \.self) { TeamNote(text: $0) }
    }

    private func from(_ name: String, tasks: Bool) -> some View {
        let picked = start.fromTasks == tasks
        return RunovaChip(text: name, tone: picked ? .primary : .soft) { intents.startFromTasks(tasks) }
            .accessibilityAddTraits(picked ? .isSelected : [])
    }
}

/// The one thing a page is for, over its whole width.
private struct TeamWideButton: View {
    let text: String
    let icon: String
    let enabled: Bool
    let action: () -> Void
    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                RunovaIcon(glyph: icon, size: 14, color: palette.primaryForeground)
                RunovaText(text, style: RunovaType.labelStrong, color: palette.primaryForeground, maxLines: 1)
            }
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(Capsule().fill(palette.primary.opacity(enabled ? 1 : 0.5)))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
    }
}

private struct TeamTaskToTake: View {
    let task: TeamStartTask
    let onToggle: () -> Void
    @Environment(\.palette) private var palette

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 6)
        Button(action: onToggle) {
            HStack(spacing: 12) {
                ZStack {
                    shape.fill(task.picked ? palette.primary : palette.foreground.opacity(0.05))
                    shape.strokeBorder(task.picked ? palette.primary : palette.foreground.opacity(0.25), lineWidth: 1)
                    if task.picked { RunovaIcon(glyph: RunovaIcons.check, size: 12, color: palette.primaryForeground) }
                }
                .frame(width: 20, height: 20)
                VStack(alignment: .leading, spacing: 0) {
                    RunovaText(task.title, style: RunovaType.labelStrong)
                    RunovaText(
                        [task.id, task.needs].compactMap { $0 }.joined(separator: " · "), style: RunovaType.small,
                        color: palette.mutedForeground)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .frame(minHeight: 52)
            .runovaGlass()
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityValue(task.picked ? "Taken" : "Not taken")
        .accessibilityAddTraits(.isButton)
    }
}

private struct TeamToPick: View {
    let team: TeamChoice
    let onPick: () -> Void
    @Environment(\.palette) private var palette

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 18)
        Button(action: onPick) {
            HStack(alignment: .top, spacing: 12) {
                ZStack {
                    Circle().strokeBorder(team.picked ? palette.primary : palette.foreground.opacity(0.3), lineWidth: 1.5)
                    if team.picked { Circle().fill(palette.primary).frame(width: 9, height: 9) }
                }
                .frame(width: 18, height: 18)
                .padding(.top, 1)
                VStack(alignment: .leading, spacing: 2) {
                    RunovaText(team.name, style: RunovaType.labelStrong)
                    RunovaText(team.members, style: RunovaType.small, color: palette.foreground.opacity(0.8))
                    if !team.description.isEmpty {
                        RunovaText(team.description, style: RunovaType.small, color: palette.mutedForeground)
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(14)
            .background(shape.fill(palette.primary.opacity(team.picked ? 0.08 : 0)))
            .modifier(RunovaGlass(radius: 18))
            .overlay { if team.picked { shape.strokeBorder(palette.primary.opacity(0.45), lineWidth: 1) } }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(team.picked ? [.isButton, .isSelected] : .isButton)
    }
}

private struct TeamHow: View {
    let start: TeamStartView
    let intents: TeamIntents
    @Environment(\.palette) private var palette

    var body: some View {
        RunovaCard(padding: 6) {
            VStack(alignment: .leading, spacing: 0) {
                BoardToggleRow(
                    title: "Let the head decide what runs in parallel",
                    detail: start.parallelBlocker
                        ?? "Only tasks that do not touch the same files, each in a folder of its own.",
                    on: start.parallel, enabled: start.parallelBlocker == nil
                ) { intents.startOption(.parallel, $0) }
                if start.parallel { atMost }
                BoardToggleRow(
                    title: "Show me the plan first", detail: "No agent starts before you approve who does what.",
                    on: start.approvePlan
                ) { intents.startOption(.approvePlan, $0) }
                BoardToggleRow(
                    title: "Tests first", detail: "Each task starts with tests that fail. The code comes after.",
                    on: start.testFirst
                ) { intents.startOption(.testFirst, $0) }
                BoardToggleRow(
                    title: "Land by itself", detail: "Puts the finished work on your branch once all tests pass.",
                    on: start.autoLand
                ) { intents.startOption(.autoLand, $0) }
                RunovaText(start.testsLabel, style: RunovaType.small, color: palette.mutedForeground)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 8)
            }
        }
    }

    private var atMost: some View {
        let soft = palette.foreground.opacity(0.06)
        return HStack(spacing: 0) {
            RunovaText("At most at the same time", style: RunovaType.label)
            Spacer(minLength: 8)
            BoardIconButton(icon: RunovaIcons.minus, label: "One less at the same time", fill: soft) {
                if start.maxParallel > 1 { intents.startParallel(start.maxParallel - 1) }
            }
            RunovaText("\(start.maxParallel)", style: RunovaType.title, alignment: .center).frame(minWidth: 34)
            BoardIconButton(icon: RunovaIcons.add, label: "One more at the same time", fill: soft) {
                if start.maxParallel < start.parallelLimit { intents.startParallel(start.maxParallel + 1) }
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 2)
    }
}

/// Something to know before the team starts here. It stops nothing.
private struct TeamNote: View {
    let text: String
    @Environment(\.palette) private var palette

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 14)
        HStack(alignment: .top, spacing: 10) {
            RunovaIcon(glyph: RunovaIcons.info, size: 15, color: palette.warning)
            RunovaText(text, style: RunovaType.small)
            Spacer(minLength: 0)
        }
        .padding(12)
        .background(shape.fill(palette.warning.opacity(0.08)))
        .overlay(shape.strokeBorder(palette.warning.opacity(0.28), lineWidth: 1))
    }
}
