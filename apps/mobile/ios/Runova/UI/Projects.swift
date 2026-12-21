import SwiftUI
import UIKit

/// What the Projects screen can ask of the core.
struct ProjectIntents {
    /// Asks the computer for its projects again.
    var refresh: () -> Void = {}
    var search: (String) -> Void = { _ in }
    /// Narrows the list to one agent's projects, or `nil` for all of them.
    var agent: (String?) -> Void = { _ in }
    var showArchived: (Bool) -> Void = { _ in }
    var clearFilters: () -> Void = {}
    /// Puts a project in the archive, or takes it back out.
    var setArchived: (_ id: String, _ archived: Bool) -> Void = { _, _ in }
    /// A project's own picture, by the key in its view.
    var icon: (String) -> Data? = { _ in nil }
}

/// The projects of the computer, searched, narrowed to an agent, and the archive behind its button.
/// A project opens to its page, on the tab asked for.
struct ProjectsScreen: View {
    let view: AppView
    let intents: AppIntents
    let onOpen: (String, ProjectSection) -> Void
    /// The project whose menu is open. Set from outside only to draw it in a picture.
    @State var menu: String? = nil

    var body: some View {
        let nothing = view.projects.isEmpty && view.archivedProjects.isEmpty
        Group {
            if nothing && view.projectsLoading {
                LoadingRows()
            } else if nothing {
                RunovaEmptyState(
                    icon: RunovaIcons.folder, title: "No projects yet",
                    detail: "Add one in Runova on this computer.")
            } else {
                ZStack {
                    ProjectList(view: view, intents: intents, onOpen: onOpen) { menu = $0 }
                    if let shown = (view.projects + view.archivedProjects).first(where: { $0.id == menu }) {
                        ProjectSheet(
                            project: shown, read: intents.projects.icon,
                            onClose: { menu = nil },
                            onOpen: { part in
                                menu = nil
                                onOpen(shown.id, part)
                            },
                            onArchive: {
                                menu = nil
                                intents.projects.setArchived(shown.id, !shown.archived)
                            }
                        )
                        .transition(.opacity)
                    }
                }
            }
        }
        // A fresh copy each time the list comes on show, so an archive made on the desktop shows here.
        .onAppear { intents.projects.refresh() }
    }
}

private struct ProjectList: View {
    let view: AppView
    let intents: AppIntents
    let onOpen: (String, ProjectSection) -> Void
    let onMenu: (String) -> Void

    private var list: ProjectListView { view.projectList }

    private func row(_ project: ProjectView) -> some View {
        ProjectRow(
            project: project, moving: list.moving.contains(project.id), read: intents.projects.icon,
            activity: view.projectPage.activity.first { $0.projectId == project.id },
            onOpen: { onOpen(project.id, .clis) },
            onPipelines: { onOpen(project.id, .pipelines) },
            onMenu: { onMenu(project.id) })
    }

    var body: some View {
        ScrollView {
            LazyVStack(spacing: 0) {
                ProjectTools(
                    query: list.query, archived: list.archived, archivedCount: Int(list.archivedCount),
                    intents: intents.projects)
                if !list.agents.isEmpty {
                    AgentChips(agents: list.agents, all: list.agent == nil, pick: intents.projects.agent)
                }
                if list.archived { ArchiveNote() }
                if let noMatch = list.noMatch {
                    VStack(spacing: 0) {
                        RunovaEmptyState(icon: RunovaIcons.search, title: "No matching projects", detail: noMatch)
                        RunovaButton(text: "Clear filters", kind: .soft, icon: RunovaIcons.close) {
                            intents.projects.clearFilters()
                        }
                        // Close under the words, not a whole empty state's margin below them.
                        .offset(y: -28)
                    }
                    .padding(.bottom, 24)
                }
                if !list.pinned.isEmpty {
                    GroupTitle(title: "Pinned", count: list.countLabel)
                    ForEach(list.pinned, id: \.id) { row($0) }
                }
                if !list.others.isEmpty {
                    GroupTitle(
                        title: list.archived ? "Archived" : (list.pinned.isEmpty ? "Projects" : "All projects"),
                        count: list.pinned.isEmpty ? list.countLabel : nil)
                    ForEach(list.others, id: \.id) { row($0) }
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 12)
            .padding(.bottom, 24)
        }
    }
}

private struct ProjectTools: View {
    let query: String
    let archived: Bool
    let archivedCount: Int
    let intents: ProjectIntents

    // The field has its own text, so typing never waits for the core.
    @State private var text = ""

    var body: some View {
        HStack(spacing: 8) {
            RunovaTextField(
                value: $text, placeholder: archived ? "Search the archive" : "Search projects",
                icon: RunovaIcons.search, label: "Search projects")
            if archived || archivedCount > 0 {
                ArchiveButton(on: archived, count: archivedCount) { intents.showArchived(!archived) }
            }
        }
        .padding(.bottom, 10)
        .onAppear { text = query }
        .onChange(of: query) { if $0 != text { text = $0 } }
        .onChange(of: text) { if $0 != query { intents.search($0) } }
    }
}

/// The way into the archive, with how much is in it, and back out.
private struct ArchiveButton: View {
    let on: Bool
    let count: Int
    let action: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        let ink = on ? palette.primary : palette.foreground.opacity(0.85)
        Button(action: action) {
            HStack(spacing: 7) {
                RunovaIcon(glyph: on ? RunovaIcons.back : RunovaIcons.archive, size: 13, color: ink)
                if on {
                    RunovaText("Active", style: RunovaType.labelStrong, color: ink, maxLines: 1)
                } else {
                    RunovaText("\(count)", style: RunovaType.caption, color: ink, maxLines: 1)
                        .padding(.horizontal, 7)
                        .padding(.vertical, 1)
                        .background(Capsule().fill(palette.foreground.opacity(0.08)))
                }
            }
            .padding(.horizontal, 14)
            .frame(minHeight: 44)
            .background(
                Capsule().fill(on ? palette.primary.opacity(0.13) : palette.foreground.opacity(0.05))
                    .overlay(
                        Capsule().strokeBorder(
                            on ? palette.primary.opacity(0.3) : palette.foreground.opacity(0.08), lineWidth: 1))
            )
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(on ? "Back to active projects" : "Show archived projects, \(count)")
        .accessibilityAddTraits(.isButton)
    }
}

private struct AgentChips: View {
    let agents: [ProjectAgentView]
    let all: Bool
    let pick: (String?) -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                AgentChip(label: "All agents", count: nil, on: all) { pick(nil) }
                ForEach(agents, id: \.agentType) { agent in
                    AgentChip(label: agent.label, count: Int(agent.count), on: agent.chosen) {
                        pick(agent.chosen ? nil : agent.agentType)
                    }
                }
            }
            .padding(.horizontal, 16)
        }
        // Out to the screen's edges, so a long row scrolls past the margin instead of being cut at it.
        .padding(.horizontal, -16)
        .padding(.bottom, 12)
    }
}

/// One agent to narrow to: lit while chosen, as the desktop's filter pill is.
private struct AgentChip: View {
    let label: String
    let count: Int?
    let on: Bool
    let action: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        let ink = on ? palette.primary : palette.foreground.opacity(0.85)
        Button(action: action) {
            HStack(spacing: 6) {
                RunovaText(label, style: RunovaType.smallMedium, color: ink, maxLines: 1)
                if let count {
                    RunovaText("\(count)", style: RunovaType.caption, color: ink.opacity(0.6), maxLines: 1)
                }
            }
            .padding(.horizontal, 13)
            .frame(minHeight: 36)
            .background(
                Capsule().fill(on ? palette.primary.opacity(0.14) : palette.foreground.opacity(0.05))
                    .overlay(
                        Capsule().strokeBorder(
                            on ? palette.primary.opacity(0.32) : palette.foreground.opacity(0.08), lineWidth: 1))
            )
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? [.isSelected] : [])
    }
}

private struct ArchiveNote: View {
    @Environment(\.palette) private var palette

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 14)
        HStack(spacing: 10) {
            RunovaIcon(glyph: RunovaIcons.archive, size: 14, color: palette.primary)
            RunovaText(
                "Archived projects stay out of the way. Restore one to work on it again.",
                style: RunovaType.small, color: palette.mutedForeground)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
        .background(shape.fill(palette.primary.opacity(0.07)))
        .overlay(shape.strokeBorder(palette.primary.opacity(0.16), lineWidth: 1))
        .padding(.bottom, 12)
    }
}

private struct GroupTitle: View {
    let title: String
    let count: String?

    @Environment(\.palette) private var palette

    var body: some View {
        HStack {
            RunovaSectionTitle(text: title)
            Spacer(minLength: 8)
            if let count {
                RunovaText(count, style: RunovaType.caption, color: palette.mutedForeground, maxLines: 1)
            }
        }
        .padding(.horizontal, 4)
        .padding(.top, 6)
        .padding(.bottom, 4)
        .accessibilityAddTraits(.isHeader)
    }
}

private struct ProjectRow: View {
    let project: ProjectView
    let moving: Bool
    let read: (String) -> Data?
    let activity: ProjectActivityView?
    let onOpen: () -> Void
    let onPipelines: () -> Void
    let onMenu: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 12) {
            Button(action: onOpen) {
                HStack(spacing: 12) {
                    ProjectTile(project: project, read: read).opacity(project.archived ? 0.7 : 1)
                    VStack(alignment: .leading, spacing: 1) {
                        RunovaText(project.name, style: RunovaType.labelStrong, maxLines: 1)
                        // What runs in it matters more on a phone than what it is, so it takes the line.
                        if let activity {
                            ActivityLine(activity: activity)
                        } else {
                            RunovaText(
                                project.detail ?? project.agentLabel, style: RunovaType.small,
                                color: palette.mutedForeground, maxLines: 1)
                        }
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if moving {
                RunovaBadge(text: project.archived ? "Restoring…" : "Archiving…").padding(.trailing, 6)
            } else {
                if let ci = project.ci {
                    // Its own target, so a glance at a failure is one tap from the runs.
                    Button(action: onPipelines) { runBadge(ci.label, ci.state) }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Pipelines \(ci.label)")
                        .accessibilityHint("Opens this project's pipelines")
                }
                Button(action: onMenu) {
                    RunovaIcon(glyph: RunovaIcons.more, size: 15, color: palette.mutedForeground)
                        .frame(width: 38, height: 38)
                        .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("More for \(project.name)")
            }
        }
        .padding(.leading, 12)
        .padding(.trailing, 6)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, minHeight: 64)
        .rowCard()
        .opacity(moving ? 0.55 : 1)
        .animation(.easeOut(duration: 0.2), value: moving)
    }
}

/// `#rrggbbaa`, the form the core hands every picked colour over in, as a colour with its opacity,
/// or `nil` for anything else.
func projectColor(_ hex: String?) -> Color? {
    guard let hex, hex.hasPrefix("#") else { return nil }
    let digits = hex.dropFirst()
    guard digits.count == 8, digits.allSatisfy(\.isHexDigit), let value = UInt32(digits, radix: 16) else {
        return nil
    }
    return Color(
        .sRGB, red: Double((value >> 24) & 0xFF) / 255, green: Double((value >> 16) & 0xFF) / 255,
        blue: Double((value >> 8) & 0xFF) / 255, opacity: Double(value & 0xFF) / 255)
}

/// Decoded pictures by key. A key names the picture itself, so it never goes stale.
@MainActor
private enum ProjectIconCache {
    private static let images = NSCache<NSString, UIImage>()

    static func image(_ key: String, read: (String) -> Data?) -> UIImage? {
        if let known = images.object(forKey: key as NSString) { return known }
        guard let data = read(key), let image = UIImage(data: data) else { return nil }
        images.setObject(image, forKey: key as NSString)
        return image
    }
}

/// The project's own picture on its tile, or the folder glyph, in the colours picked on the desktop.
struct ProjectTile: View {
    let project: ProjectView
    let read: (String) -> Data?
    var size: CGFloat = 42

    @Environment(\.palette) private var palette

    var body: some View {
        let fill = projectColor(project.iconBgColor)
        let shape = RoundedRectangle(cornerRadius: size * 0.3)
        ZStack {
            shape.fill(fill ?? palette.primary.opacity(0.12))
            if let key = project.icon, let image = ProjectIconCache.image(key, read: read) {
                // Inset rather than edge to edge, as the desktop draws it.
                Image(uiImage: image).resizable().scaledToFit().frame(width: size * 0.6, height: size * 0.6)
            } else {
                RunovaIcon(
                    glyph: RunovaIcons.folder, size: size * 0.42,
                    color: projectColor(project.iconColor) ?? palette.primary)
            }
        }
        .frame(width: size, height: size)
        .overlay(shape.strokeBorder(fill != nil ? Color.white.opacity(0.12) : palette.primary.opacity(0.18), lineWidth: 1))
        .accessibilityHidden(true)
    }
}

/// What can be done with one project: open it on a tab of its page, and the archive.
private struct ProjectSheet: View {
    let project: ProjectView
    let read: (String) -> Data?
    let onClose: () -> Void
    let onOpen: (ProjectSection) -> Void
    let onArchive: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        ZStack(alignment: .bottom) {
            Color.black.opacity(0.55).ignoresSafeArea().onTapGesture(perform: onClose)
            VStack(alignment: .leading, spacing: 6) {
                Capsule().fill(palette.foreground.opacity(0.18)).frame(width: 36, height: 4)
                    .frame(maxWidth: .infinity)
                HStack(spacing: 14) {
                    ProjectTile(project: project, read: read, size: 52)
                    VStack(alignment: .leading, spacing: 0) {
                        RunovaText(project.name, style: RunovaType.heading, maxLines: 1)
                            .accessibilityAddTraits(.isHeader)
                        RunovaText(
                            project.archived ? "\(project.agentLabel) · Archived" : project.agentLabel,
                            style: RunovaType.small, color: palette.mutedForeground, maxLines: 1)
                    }
                    Spacer(minLength: 0)
                }
                .padding(.top, 8)
                .padding(.bottom, 4)
                if !project.description.isEmpty {
                    RunovaText(project.description, style: RunovaType.small, color: palette.mutedForeground)
                }
                if !project.tags.isEmpty {
                    HStack(spacing: 6) {
                        ForEach(project.tags, id: \.self) { RunovaBadge(text: $0) }
                    }
                }
                VStack(spacing: 6) {
                    SheetAction(
                        title: "Open project", icon: RunovaIcons.folder, tone: .primary,
                        detail: "Its CLIs, Git, pipelines and tasks.") { onOpen(.clis) }
                    SheetAction(title: "Git", icon: RunovaIcons.git, tone: .primary) { onOpen(.git) }
                    if project.hasRepository {
                        SheetAction(title: "Pipelines", icon: RunovaIcons.pipelines, tone: .primary) { onOpen(.pipelines) }
                    }
                    if project.archived {
                        SheetAction(
                            title: "Restore project", icon: RunovaIcons.undo, tone: .success,
                            detail: "Back on the list, ready to work on.", action: onArchive)
                    } else {
                        SheetAction(
                            title: "Archive project", icon: RunovaIcons.archive, tone: .warning,
                            detail: "Off the list and unpinned. Nothing in its folder changes.", action: onArchive)
                    }
                }
                .padding(.top, 8)
            }
            .padding(.horizontal, 16)
            .padding(.top, 10)
            .padding(.bottom, 18)
            .background(
                RoundedRectangle(cornerRadius: 24).fill(palette.popover).ignoresSafeArea(edges: .bottom)
            )
            .overlay(RoundedRectangle(cornerRadius: 24).strokeBorder(palette.foreground.opacity(0.1), lineWidth: 1))
        }
    }
}

private struct SheetAction: View {
    let title: String
    let icon: String
    let tone: BadgeTone
    var detail: String?
    let action: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 14)
        Button(action: action) {
            HStack(spacing: 12) {
                RunovaIconTile(icon: icon, tone: tone, size: 34)
                VStack(alignment: .leading, spacing: 0) {
                    RunovaText(title, style: RunovaType.labelStrong, maxLines: 1)
                    if let detail {
                        RunovaText(detail, style: RunovaType.small, color: palette.mutedForeground, maxLines: 2)
                    }
                }
                Spacer(minLength: 0)
                RunovaIcon(glyph: RunovaIcons.forward, size: 11, color: palette.mutedForeground.opacity(0.7))
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 9)
            .frame(maxWidth: .infinity, minHeight: 56)
            .background(shape.fill(palette.foreground.opacity(0.04)))
            .overlay(shape.strokeBorder(palette.foreground.opacity(0.07), lineWidth: 1))
            .contentShape(shape)
        }
        .buttonStyle(.plain)
    }
}
