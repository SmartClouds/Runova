import SwiftUI

/// The tab of a project's page. The page's own tabs follow it: "project/git" and so on.
let projectTabId = "project"

/// The bar's tab for a tab of the page. CLIs, the first, is the page itself.
func projectTab(_ section: ProjectSection) -> String {
    switch section {
    case .clis: return projectTabId
    case .git: return "\(projectTabId)/git"
    case .pipelines: return "\(projectTabId)/pipelines"
    case .tasks: return "\(projectTabId)/tasks"
    }
}

/// The tab of the page a bar tab asks for, or `nil` when it is not the page. "git" and "tasks",
/// which were tabs of their own before the page, open it on those tabs.
func projectSection(of tab: String) -> ProjectSection? {
    switch tab {
    case projectTabId: return .clis
    case "git": return .git
    case "tasks": return .tasks
    default: return [ProjectSection.git, .pipelines, .tasks].first { projectTab($0) == tab }
    }
}

/// The tab on show, or the first when the chosen one is not there (Pipelines without a repository).
func shownSection(_ sections: [ProjectSectionView], _ chosen: ProjectSection) -> ProjectSection {
    sections.contains { $0.section == chosen } ? chosen : .clis
}

extension ProjectSection {
    /// The part of the core the tab keeps fresh while it is on show.
    var shows: Section {
        switch self {
        case .clis: return .clis
        case .git: return .git
        case .pipelines: return .pipelines
        case .tasks: return .tasks
        }
    }

    var icon: String {
        switch self {
        case .clis: return RunovaIcons.terminal
        case .git: return RunovaIcons.git
        case .pipelines: return RunovaIcons.pipelines
        case .tasks: return RunovaIcons.doneAll
        }
    }
}

/// The project's own top: back to the list, and its name, which switches to another project.
struct ProjectTopBar: View {
    let project: ProjectView
    let systemName: String
    let read: (String) -> Data?
    let onBack: () -> Void
    let onSwitch: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 8) {
            Button(action: onBack) {
                RunovaIcon(glyph: RunovaIcons.back, size: 14)
                    .frame(width: 40, height: 40)
                    .background(Circle().fill(palette.foreground.opacity(0.05)))
                    .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Back to projects")
            Button(action: onSwitch) {
                HStack(spacing: 11) {
                    ProjectTile(project: project, read: read, size: 38)
                    VStack(alignment: .leading, spacing: 0) {
                        RunovaText(project.name, style: RunovaType.title, maxLines: 1)
                        RunovaText(
                            "\(systemName) · \(project.agentLabel)", style: RunovaType.small,
                            color: palette.mutedForeground, maxLines: 1)
                    }
                    RunovaIcon(glyph: RunovaIcons.down, size: 10, color: palette.mutedForeground)
                        .frame(width: 24, height: 24)
                        .background(Circle().fill(palette.foreground.opacity(0.07)))
                    Spacer(minLength: 0)
                }
                .padding(6)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(project.name), switch project")
            .accessibilityAddTraits([.isButton, .isHeader])
        }
        .padding(.leading, 8)
        .padding(.trailing, 12)
        .frame(minHeight: 60)
    }
}

private func ciInk(_ state: PipelineRunState, _ palette: RunovaPalette) -> Color {
    switch state {
    case .success: return palette.success
    case .failed: return palette.destructive
    case .running, .queued: return palette.warning
    case .other: return palette.mutedForeground
    }
}

/// The page's tabs: each with its icon, and what is going on in it at a glance.
struct ProjectSectionTabs: View {
    let sections: [ProjectSectionView]
    let chosen: ProjectSection
    let onChoose: (ProjectSection) -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 6) {
            ForEach(sections, id: \.section) { tab in
                let on = tab.section == chosen
                let ink = on ? palette.primary : palette.mutedForeground
                let shape = RoundedRectangle(cornerRadius: 14)
                Button {
                    onChoose(tab.section)
                } label: {
                    VStack(spacing: 4) {
                        RunovaIcon(glyph: tab.section.icon, size: 17, color: ink)
                            .overlay(alignment: .topTrailing) {
                                if let ci = tab.ci {
                                    Circle().fill(ciInk(ci, palette)).frame(width: 6, height: 6)
                                        .padding(1.5)
                                        .background(Circle().fill(palette.card))
                                        .offset(x: 3, y: -2)
                                }
                            }
                        HStack(spacing: 4) {
                            RunovaText(
                                tab.label, style: on ? RunovaType.labelStrong : RunovaType.caption, color: ink,
                                maxLines: 1)
                            if let badge = tab.badge {
                                let tone = tab.attention ? palette.warning : ink
                                RunovaText(badge, style: RunovaType.caption, color: tone, maxLines: 1)
                                    .padding(.horizontal, 5)
                                    .frame(minWidth: 16)
                                    .background(Capsule().fill(tone.opacity(0.16)))
                            }
                        }
                    }
                    .frame(maxWidth: .infinity, minHeight: 58)
                    .background(shape.fill(on ? palette.primary.opacity(0.13) : palette.foreground.opacity(0.04)))
                    .overlay(
                        shape.strokeBorder(
                            on ? palette.primary.opacity(0.3) : palette.foreground.opacity(0.06), lineWidth: 1)
                    )
                    .contentShape(shape)
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(tab.description)
                .accessibilityAddTraits(on ? [.isButton, .isSelected] : [.isButton])
            }
        }
        .padding(.horizontal, 12)
        .padding(.bottom, 8)
    }
}

/// What runs in a project, in a line: amber while a CLI waits for an answer, green otherwise.
struct ActivityLine: View {
    let activity: ProjectActivityView

    @Environment(\.palette) private var palette

    var body: some View {
        let ink = activity.waiting > 0 ? palette.warning : palette.success
        HStack(spacing: 6) {
            Circle().fill(ink).frame(width: 7, height: 7)
            RunovaText(activity.label, style: RunovaType.smallMedium, color: ink, maxLines: 1)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(activity.description)
    }
}

/// Every project in use, to open on the same tab without going back to the list.
struct ProjectSwitcher: View {
    let page: ProjectPageView
    let read: (String) -> Data?
    let onPick: (String) -> Void
    let onClose: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        RunovaSheet(title: "Switch project", onClose: onClose) {
            ScrollView {
                VStack(spacing: 6) {
                    ForEach(page.switcher, id: \.id) { project in
                        let on = project.id == page.project?.id
                        let activity = page.activity.first { $0.projectId == project.id }
                        let shape = RoundedRectangle(cornerRadius: 14)
                        Button {
                            if on { onClose() } else { onPick(project.id) }
                        } label: {
                            HStack(spacing: 12) {
                                ProjectTile(project: project, read: read, size: 36)
                                VStack(alignment: .leading, spacing: 1) {
                                    RunovaText(project.name, style: RunovaType.labelStrong, maxLines: 1)
                                    if let activity {
                                        ActivityLine(activity: activity)
                                    } else {
                                        RunovaText(
                                            project.agentLabel, style: RunovaType.small,
                                            color: palette.mutedForeground, maxLines: 1)
                                    }
                                }
                                Spacer(minLength: 0)
                                if on { RunovaIcon(glyph: RunovaIcons.check, size: 13, color: palette.primary) }
                            }
                            .padding(.horizontal, 12)
                            .padding(.vertical, 9)
                            .frame(maxWidth: .infinity, minHeight: 58)
                            .background(shape.fill(on ? palette.primary.opacity(0.1) : palette.foreground.opacity(0.04)))
                            .overlay(
                                shape.strokeBorder(
                                    on ? palette.primary.opacity(0.28) : palette.foreground.opacity(0.06), lineWidth: 1)
                            )
                            .contentShape(shape)
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(on ? [.isSelected] : [])
                    }
                }
            }
            .frame(maxHeight: 520)
        }
    }
}

/// The page's content under its tabs.
struct ProjectSectionBody: View {
    let view: AppView
    let section: ProjectSection
    let intents: AppIntents

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Group {
                switch section {
                case .clis: ClisScreen(view: view, intents: intents, inProject: true)
                case .git: GitSection(view: view, intents: intents.git)
                case .pipelines: ProjectPipelines(view: view, intents: intents.pipelines)
                case .tasks: TasksTab(view: view, intents: intents.tasks)
                }
            }
            .frame(maxHeight: .infinity, alignment: .top)
            if section != .clis, let error = view.error { ErrorLine(message: error, onDismiss: intents.dismissError) }
        }
    }
}
