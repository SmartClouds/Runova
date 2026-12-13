import SwiftUI

private enum TeamChoosing { case person, project }

/// What happened, newest first: in one run, or in every run there ever was (E172).
struct TeamLogScreen: View {
    let log: TeamLogView
    let error: String?
    let intents: TeamIntents
    @State private var text: String
    @State private var choosing: TeamChoosing?

    init(log: TeamLogView, error: String?, intents: TeamIntents) {
        self.log = log
        self.error = error
        self.intents = intents
        _text = State(initialValue: log.text)
    }

    var body: some View {
        RunovaScreen(title: log.title, subtitle: "Who did what", onBack: intents.back) {
            VStack(alignment: .leading, spacing: 10) {
                RunovaTextField(
                    value: $text, placeholder: "Search what was said and done", icon: RunovaIcons.search,
                    label: "Search the log"
                )
                .padding(.horizontal, 14)
                filters
                choices
                entries.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            }
            .padding(.top, 12)
        }
        // A moment after the last letter, so that a word is one search and not seven.
        .task(id: text) {
            guard text != log.text else { return }
            try? await Task.sleep(nanoseconds: 300_000_000)
            if !Task.isCancelled { intents.logSearch(text) }
        }
        .overlay {
            switch choosing {
            case .person:
                TeamChooseSheet(
                    title: "Who", all: "Anyone", choices: log.people.map { ($0, $0) }, picked: log.person,
                    onPick: intents.logPerson
                ) { choosing = nil }
            case .project:
                TeamChooseSheet(
                    title: "Which project", all: "All projects", choices: log.projects.map { ($0.id, $0.name) },
                    picked: log.project, onPick: intents.logProject
                ) { choosing = nil }
            case nil: EmptyView()
            }
        }
    }

    private var filters: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(log.filters, id: \.id) { filter in
                    RunovaChip(text: filter.label, tone: filter.picked ? .primary : .soft) {
                        intents.logFilter(filter.id)
                    }
                    .accessibilityAddTraits(filter.picked ? .isSelected : [])
                }
            }
            .padding(.horizontal, 14)
        }
    }

    private var choices: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                RunovaChip(
                    text: log.person ?? "Anyone", icon: RunovaIcons.account, tone: log.person == nil ? .soft : .primary
                ) { choosing = .person }
                if !log.projects.isEmpty {
                    RunovaChip(
                        text: log.projects.first { $0.id == log.project }?.name ?? "All projects",
                        icon: RunovaIcons.folder, tone: log.project == nil ? .soft : .primary
                    ) { choosing = .project }
                }
            }
            .padding(.horizontal, 14)
        }
    }

    @ViewBuilder private var entries: some View {
        if !log.entries.isEmpty {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 8) {
                    ForEach(log.entries, id: \.id) { TeamLogRow(entry: $0, intents: intents) }
                    if log.more {
                        RunovaButton(text: "Older entries", kind: .soft, enabled: !log.loading, action: intents.logMore)
                            .frame(maxWidth: .infinity)
                    }
                }
                .padding(.horizontal, 14)
                .padding(.bottom, 24)
            }
            .scrollDismissesKeyboard(.interactively)
            .overlay(alignment: .bottom) { problem }
        } else if log.loading {
            LoadingRows()
        } else {
            RunovaEmptyState(
                icon: RunovaIcons.history, title: "Nothing found", detail: "Try other words, or another filter."
            )
            .overlay(alignment: .bottom) { problem }
        }
    }

    @ViewBuilder private var problem: some View {
        if let error { BoardProblemBar(text: error).padding(12) }
    }
}

private struct TeamChooseSheet: View {
    let title: String
    let all: String
    let choices: [(id: String, name: String)]
    let picked: String?
    let onPick: (String?) -> Void
    let onClose: () -> Void

    private func pick(_ id: String?) {
        onPick(id)
        onClose()
    }

    var body: some View {
        BoardSheet(title: title, onClose: onClose) {
            BoardMenuRow(all, picked: picked == nil) { pick(nil) }
            ForEach(choices, id: \.id) { choice in
                BoardMenuRow(choice.name, picked: picked == choice.id) { pick(choice.id) }
            }
        }
    }
}

private struct TeamLogRow: View {
    let entry: TeamLogEntry
    let intents: TeamIntents
    @State private var open = false
    @Environment(\.palette) private var palette

    var body: some View {
        HStack(alignment: .top, spacing: 0) {
            Button {
                if let task = entry.task { intents.openTask(entry.run, task) } else { intents.open(entry.run) }
            } label: {
                VStack(alignment: .leading, spacing: 3) {
                    RunovaText(entry.summary, style: RunovaType.labelStrong)
                    RunovaText("\(entry.when) · \(entry.meta)", style: RunovaType.small, color: palette.mutedForeground)
                    if open, let detail = entry.detail {
                        RunovaText(detail, style: RunovaType.small).padding(.top, 5)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.vertical, 11)
                .padding(.leading, 14)
                .padding(.trailing, entry.detail == nil ? 14 : 4)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if entry.detail != nil {
                BoardIconButton(
                    icon: open ? RunovaIcons.up : RunovaIcons.down,
                    label: open ? "Less about: \(entry.summary)" : "More about: \(entry.summary)",
                    ink: palette.mutedForeground
                ) { open.toggle() }
                .padding(.top, 4)
                .padding(.trailing, 4)
            }
        }
        .runovaGlass()
    }
}
