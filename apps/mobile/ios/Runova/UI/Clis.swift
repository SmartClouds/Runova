import SwiftUI

/// What the CLIs screen can ask for. The core searches, filters and orders.
struct ClisIntents {
    var search: (String) -> Void = { _ in }
    var filter: (CliFilter) -> Void = { _ in }
    var sort: (CliSort) -> Void = { _ in }
    var clearFilters: () -> Void = {}
    /// The CLIs waiting for an answer, with any search that would hide them dropped.
    var showWaiting: () -> Void = {}
    /// Offers the CLIs that can start in the open project.
    var new: () -> Void = {}
    var start: (String) -> Void = { _ in }
    var closeNew: () -> Void = {}
}

func agentTone(_ status: AgentState?) -> BadgeTone {
    switch status {
    case .needsInput: return .warning
    case .working: return .primary
    case .done: return .success
    default: return .neutral
    }
}

private func filterTone(_ filter: CliFilter) -> BadgeTone {
    switch filter {
    case .needsInput: return .warning
    case .working: return .primary
    case .done: return .success
    default: return .neutral
    }
}

/// Every CLI on the computer, or with `inProject` only the open project's, which its page names.
struct ClisScreen: View {
    let view: AppView
    let intents: AppIntents
    var inProject = false

    @State private var sorting = false

    private var list: CliListView { view.cliList }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if list.countLabel == nil && view.terminalsLoading {
                LoadingRows()
            } else if list.countLabel == nil {
                if !inProject, let name = list.projectName {
                    ProjectChip(name: name, intents: intents).padding(.leading, 16).padding(.top, 12)
                }
                RunovaEmptyState(
                    icon: RunovaIcons.terminal, title: "No CLIs running",
                    detail: list.projectName.map { "Nothing is running in \($0) right now." }
                        ?? "Start one in Runova on this computer and it shows up here.")
                if inProject, list.canStart {
                    RunovaButton(text: "New CLI", icon: RunovaIcons.add, action: intents.clis.new)
                        .frame(maxWidth: .infinity)
                }
            } else {
                ClisHeader(
                    list: list, sorting: $sorting, canStart: inProject && list.canStart, intents: intents.clis)
                ClisList(list: list, intents: intents, inProject: inProject)
            }
            if let error = view.error { ErrorLine(message: error, onDismiss: intents.dismissError) }
        }
    }
}

private struct ProjectChip: View {
    let name: String
    let intents: AppIntents

    var body: some View {
        RunovaChip(text: name, icon: RunovaIcons.folder, tone: .primary) { intents.selectProject(nil) }
            .accessibilityLabel("Show every project's CLIs, not only \(name)")
    }
}

private struct ClisHeader: View {
    let list: CliListView
    @Binding var sorting: Bool
    let canStart: Bool
    let intents: ClisIntents

    // The field keeps its own text, so typing never waits for the core.
    @State private var text = ""
    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                ZStack(alignment: .trailing) {
                    RunovaTextField(value: $text, placeholder: "Search CLIs", icon: RunovaIcons.search, label: "Search CLIs")
                    if !text.isEmpty {
                        Button {
                            text = ""
                        } label: {
                            RunovaIcon(glyph: RunovaIcons.close, size: 11, color: palette.mutedForeground)
                                .frame(width: 32, height: 32)
                                .background(Circle().fill(palette.foreground.opacity(0.06)))
                                .contentShape(Circle())
                        }
                        .buttonStyle(.plain)
                        .padding(.trailing, 6)
                        .accessibilityLabel("Clear search")
                    }
                }
                SortButton(changed: list.sort != .status, open: sorting) {
                    withAnimation(.easeOut(duration: 0.2)) { sorting.toggle() }
                }
                if canStart { NewButton(action: intents.new) }
            }
            if sorting {
                SortStrip(list: list, intents: intents)
                    .transition(.opacity.combined(with: .move(edge: .top)))
            }
            // Edge to edge, so a tab past the screen scrolls in from under its edge rather than being cut.
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(list.filters, id: \.label) { tab in FilterTab(tab: tab, intents: intents) }
                }
                .padding(.horizontal, 16)
            }
            .padding(.horizontal, -16)
        }
        .padding(.horizontal, 16)
        .padding(.top, 14)
        .padding(.bottom, 4)
        .onAppear { text = list.query }
        .onChange(of: text) { typed in if typed != list.query { intents.search(typed) } }
        .onChange(of: list.query) { query in if query != text { text = query } }
    }
}

private struct SortButton: View {
    let changed: Bool
    let open: Bool
    let action: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        let lit = changed || open
        Button(action: action) {
            RunovaIcon(glyph: RunovaIcons.sort, size: 15, color: lit ? palette.primary : palette.foreground.opacity(0.8))
                .frame(width: 44, height: 44)
                .background(Circle().fill(lit ? palette.primary.opacity(0.13) : palette.foreground.opacity(0.05)))
                .overlay(
                    Circle().strokeBorder(
                        open ? palette.primary.opacity(0.45) : palette.foreground.opacity(0.08), lineWidth: 1))
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Sort")
        .accessibilityAddTraits(open ? .isSelected : [])
    }
}

private struct NewButton: View {
    let action: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: action) {
            RunovaIcon(glyph: RunovaIcons.add, size: 16, color: palette.primaryForeground)
                .frame(width: 44, height: 44)
                .background(Circle().fill(palette.primary))
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("New CLI")
    }
}

/// The CLIs installed on the computer, to start one in the open project.
struct NewCliSheet: View {
    let new: NewCliView
    let intents: ClisIntents

    @Environment(\.palette) private var palette

    var body: some View {
        RunovaSheet(title: "New CLI", onClose: intents.closeNew) {
            RunovaText(
                "Starts in \(new.projectName) on this computer and opens here.", style: RunovaType.small,
                color: palette.mutedForeground)
            if let message = new.message {
                RunovaText(message, style: RunovaType.small, color: palette.warning)
            }
            if new.loading {
                LoadingRows()
            } else if new.choices.count > 7 {
                ScrollView { rows }.frame(maxHeight: 460)
            } else {
                rows
            }
        }
    }

    private var rows: some View {
        VStack(spacing: 6) {
            ForEach(new.choices, id: \.id) { choice in
                CliChoiceRow(choice: choice, starting: new.starting) { intents.start(choice.id) }
            }
        }
    }
}

private struct CliChoiceRow: View {
    let choice: CliChoiceView
    let starting: String?
    let onStart: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        let mine = starting == choice.id
        let shape = RoundedRectangle(cornerRadius: 14)
        Button(action: onStart) {
            HStack(spacing: 12) {
                RunovaIconTile(icon: RunovaIcons.agent, tone: choice.isDefault ? .primary : .neutral, size: 36)
                RunovaText(choice.name, style: RunovaType.labelStrong, maxLines: 1)
                Spacer(minLength: 0)
                if mine {
                    RunovaBadge(text: "Starting", tone: .primary, dot: true)
                } else if choice.isDefault {
                    RunovaBadge(text: "Default", tone: .neutral)
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, minHeight: 56)
            .background(shape.fill(mine ? palette.primary.opacity(0.1) : palette.foreground.opacity(0.04)))
            .overlay(
                shape.strokeBorder(
                    mine ? palette.primary.opacity(0.28) : palette.foreground.opacity(0.06), lineWidth: 1)
            )
            .contentShape(shape)
        }
        .buttonStyle(.plain)
        .disabled(starting != nil)
        .opacity(starting == nil || mine ? 1 : 0.45)
        .accessibilityHint("Starts it")
    }
}

/// The order, as a segmented control that opens under the search.
private struct SortStrip: View {
    let list: CliListView
    let intents: ClisIntents

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            RunovaSectionTitle(text: "Sort by").padding(.leading, 4)
            HStack(spacing: 2) {
                ForEach(list.sorts, id: \.label) { sort in
                    Button {
                        intents.sort(sort.sort)
                    } label: {
                        RunovaText(
                            sort.label, style: RunovaType.labelStrong,
                            color: sort.chosen ? palette.primary : palette.mutedForeground, maxLines: 1
                        )
                        .frame(maxWidth: .infinity, minHeight: 34)
                        .background(Capsule().fill(sort.chosen ? palette.primary.opacity(0.16) : Color.clear))
                        .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Sort by \(sort.label)")
                    .accessibilityAddTraits(sort.chosen ? .isSelected : [])
                }
            }
            .padding(3)
            .background(Capsule().fill(palette.foreground.opacity(0.05)))
        }
    }
}

/// A tab for one status, with how many the search leaves under it.
private struct FilterTab: View {
    let tab: CliFilterView
    let intents: ClisIntents

    @Environment(\.palette) private var palette

    var body: some View {
        let ink = tab.chosen ? palette.primary : palette.foreground.opacity(0.85)
        Button {
            intents.filter(tab.filter)
        } label: {
            HStack(spacing: 7) {
                if tab.filter != .all && tab.filter != .shells {
                    Circle().fill(palette.ink(filterTone(tab.filter))).frame(width: 6, height: 6)
                }
                RunovaText(tab.label, style: RunovaType.smallMedium, color: ink, maxLines: 1)
                RunovaText(String(tab.count), style: RunovaType.caption, color: ink, maxLines: 1)
                    .padding(.horizontal, 6)
                    .frame(minWidth: 22, minHeight: 22)
                    .background(
                        Capsule().fill(tab.chosen ? palette.primary.opacity(0.22) : palette.foreground.opacity(0.08)))
            }
            .padding(.leading, 12)
            .padding(.trailing, 6)
            .frame(minHeight: 34)
            .background(Capsule().fill(tab.chosen ? palette.primary.opacity(0.14) : palette.foreground.opacity(0.05)))
            .overlay(
                Capsule().strokeBorder(
                    tab.chosen ? palette.primary.opacity(0.4) : palette.foreground.opacity(0.07), lineWidth: 1))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(tab.label), \(tab.count)")
        .accessibilityAddTraits(.isButton)
        .accessibilityAddTraits(tab.chosen ? .isSelected : [])
    }
}

private struct ClisList: View {
    let list: CliListView
    let intents: AppIntents
    let inProject: Bool

    @Environment(\.palette) private var palette

    private var narrowed: Bool {
        (list.projectName != nil && !inProject) || list.filter != .all
            || !list.query.trimmingCharacters(in: .whitespaces).isEmpty
    }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                // "5 CLIs" would only repeat the All tab, so the count shows once the list is narrowed.
                if narrowed {
                    HStack(spacing: 8) {
                        if !inProject, let name = list.projectName { ProjectChip(name: name, intents: intents) }
                        Spacer(minLength: 0)
                        if let count = list.countLabel {
                            RunovaText(count, style: RunovaType.small, color: palette.mutedForeground, maxLines: 1)
                        }
                    }
                    .padding(.bottom, 4)
                }
                if let attention = list.attentionLabel, list.filter != .needsInput {
                    AttentionCard(label: attention, onShow: intents.clis.showWaiting)
                }
                if let message = list.noMatch {
                    NoMatch(message: message, onClear: intents.clis.clearFilters)
                }
                ForEach(Array(list.groups.enumerated()), id: \.offset) { _, group in
                    if let title = group.title { GroupHeading(title: title, group: group) }
                    ForEach(group.rows, id: \.sessionId) { row in
                        CliRow(row: row) { intents.openTerminal(row.sessionId) }
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 16)
        }
    }
}

/// Says when a CLI is waiting, wherever the list is scrolled to or filtered by.
private struct AttentionCard: View {
    let label: String
    let onShow: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: onShow) {
            HStack(spacing: 12) {
                RunovaIconTile(icon: RunovaIcons.warning, tone: .warning, size: 32)
                RunovaText(label, style: RunovaType.labelStrong, maxLines: 2)
                Spacer(minLength: 0)
                RunovaText("Show", style: RunovaType.labelStrong, color: palette.warning, maxLines: 1)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .background(RoundedRectangle(cornerRadius: 14).fill(palette.warning.opacity(0.1)))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(palette.warning.opacity(0.28), lineWidth: 1))
            .contentShape(RoundedRectangle(cornerRadius: 14))
        }
        .buttonStyle(.plain)
        .padding(.vertical, 6)
        .accessibilityHint("Shows them")
    }
}

private struct NoMatch: View {
    let message: String
    let onClear: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(spacing: 14) {
            RunovaIconTile(icon: RunovaIcons.search, tone: .neutral, size: 48)
            RunovaText(message, color: palette.mutedForeground, alignment: .center)
            RunovaButton(text: "Show all CLIs", kind: .soft, icon: RunovaIcons.eraser, action: onClear)
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 24)
        .padding(.vertical, 40)
    }
}

private struct GroupHeading: View {
    let title: String
    let group: CliGroupView

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 8) {
            if let status = group.status {
                Circle().fill(palette.ink(agentTone(status))).frame(width: 7, height: 7)
            }
            RunovaSectionTitle(text: title)
            RunovaText(group.countLabel, style: RunovaType.caption, color: palette.mutedForeground.opacity(0.6))
        }
        .padding(.leading, 4)
        .padding(.top, 14)
        .padding(.bottom, 4)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}

private struct CliRow: View {
    let row: CliRowView
    let onOpen: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: onOpen) {
            HStack(spacing: 12) {
                RunovaIconTile(
                    icon: row.status == nil ? RunovaIcons.terminal : RunovaIcons.agent, tone: agentTone(row.status),
                    size: 40)
                VStack(alignment: .leading, spacing: 2) {
                    RunovaText(row.title, style: RunovaType.labelStrong, maxLines: 1)
                    RunovaText(row.detail, style: RunovaType.small, color: palette.mutedForeground, maxLines: 1)
                }
                Spacer(minLength: 0)
                VStack(alignment: .trailing, spacing: 5) {
                    if let label = row.statusLabel {
                        RunovaBadge(text: label, tone: agentTone(row.status), dot: true)
                    }
                    HStack(spacing: 4) {
                        RunovaIcon(glyph: RunovaIcons.clock, size: 9, color: palette.mutedForeground.opacity(0.7))
                        RunovaText(
                            row.startedLabel, style: RunovaType.caption, color: palette.mutedForeground.opacity(0.85),
                            maxLines: 1)
                    }
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, minHeight: 66)
            .rowCard()
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}
