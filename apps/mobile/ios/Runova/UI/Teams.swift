import SwiftUI

/// What the Teams screens can ask the core to do (E172).
struct TeamIntents {
    var open: (String) -> Void = { _ in }
    /// Leaves what is on top: a task, the log, the form for a new team, or the run.
    var back: () -> Void = {}
    var answer: (_ question: String, _ text: String) -> Void = { _, _ in }
    var message: (String) -> Void = { _ in }
    var rejectPlan: (String) -> Void = { _ in }
    var approve: () -> Void = {}
    var land: () -> Void = {}
    var pause: () -> Void = {}
    var resume: (_ withoutTests: Bool) -> Void = { _ in }
    var stop: () -> Void = {}
    var retry: (_ task: String, _ note: String) -> Void = { _, _ in }
    var skip: (String) -> Void = { _ in }
    var openTerminal: (String) -> Void = { _ in }
    var sendAgain: () -> Void = {}
    var forgetUnsent: () -> Void = {}
    var openTask: (_ run: String, _ task: String) -> Void = { _, _ in }
    /// The log of a run, or of every run.
    var openLog: (_ run: String?) -> Void = { _ in }
    var logFilter: (String) -> Void = { _ in }
    var logSearch: (String) -> Void = { _ in }
    var logPerson: (String?) -> Void = { _ in }
    var logProject: (String?) -> Void = { _ in }
    var logMore: () -> Void = {}
    var openStart: (_ project: String?) -> Void = { _ in }
    var startProject: (String) -> Void = { _ in }
    var startTeam: (String) -> Void = { _ in }
    var startFromTasks: (Bool) -> Void = { _ in }
    var startTask: (String) -> Void = { _ in }
    var startOption: (TeamOption, Bool) -> Void = { _, _ in }
    var startParallel: (UInt8) -> Void = { _ in }
    var start: (_ goal: String?) -> Void = { _ in }
}

func teamTrimmed(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

func teamBadge(_ tone: TeamTone) -> BadgeTone {
    switch tone {
    case .neutral: return .neutral
    case .primary: return .primary
    case .success: return .success
    case .warning: return .warning
    case .danger: return .danger
    }
}

struct TeamStatusBadge: View {
    let status: TeamStatusView

    var body: some View { RunovaBadge(text: status.label, tone: teamBadge(status.tone), dot: status.live) }
}

/// Buttons side by side, and under each other where they do not fit.
struct TeamButtons<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View { BoardFlow(spacing: 8, lineSpacing: 8) { content() } }
}

/// Something that waits for the user, in the colour of how it stands.
struct TeamWaiting<Content: View>: View {
    let tone: TeamTone
    let icon: String
    let title: String
    var description: String?
    @ViewBuilder let content: () -> Content
    @Environment(\.palette) private var palette

    var body: some View {
        let ink = palette.ink(teamBadge(tone))
        let shape = RoundedRectangle(cornerRadius: 18)
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 12) {
                RunovaIconTile(icon: icon, tone: teamBadge(tone))
                VStack(alignment: .leading, spacing: 2) {
                    RunovaText(title, style: RunovaType.title).accessibilityAddTraits(.isHeader)
                    if let description {
                        RunovaText(description, style: RunovaType.small, color: palette.mutedForeground)
                    }
                }
                Spacer(minLength: 0)
            }
            content()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(shape.fill(ink.opacity(0.07)))
        .overlay(shape.strokeBorder(ink.opacity(0.3), lineWidth: 1))
    }
}

/// A heading with what stands beside it.
struct TeamTitle: View {
    let text: String
    var detail = ""
    var live = false
    @Environment(\.palette) private var palette

    var body: some View {
        HStack(alignment: .lastTextBaseline) {
            RunovaText(text, style: RunovaType.heading).accessibilityAddTraits(.isHeader)
            Spacer(minLength: 8)
            if !detail.isEmpty {
                RunovaText(detail, style: RunovaType.small, color: live ? palette.primary : palette.mutedForeground)
            }
        }
        .padding(.top, 8)
        .padding(.horizontal, 2)
    }
}

/// Words the connection swallowed. They stay until they arrive or are thrown away.
struct TeamUnsent: View {
    let words: String
    let intents: TeamIntents

    var body: some View {
        TeamWaiting(
            tone: .warning, icon: RunovaIcons.warning, title: "This did not reach the computer",
            description: "The connection dropped on the way."
        ) {
            RunovaText(words)
            TeamButtons {
                RunovaButton(text: "Send again", icon: RunovaIcons.send, action: intents.sendAgain)
                RunovaButton(text: "Discard", kind: .ghost, action: intents.forgetUnsent)
            }
        }
    }
}

// MARK: - The runs

struct TeamsTab: View {
    let view: AppView
    let intents: TeamIntents

    var body: some View {
        let teams = view.teams
        if let reason = teams.unavailable {
            RunovaEmptyState(icon: RunovaIcons.team, title: "Not from here yet", detail: reason)
        } else if teams.runs.isEmpty, teams.unsent == nil {
            if teams.loading {
                LoadingRows()
            } else {
                VStack(spacing: 0) {
                    RunovaEmptyState(
                        icon: RunovaIcons.team, title: "No teams yet",
                        detail:
                            "One agent leads, others write tests, build and review. You approve the plan and land the result."
                    )
                    RunovaButton(text: "Start a team", icon: RunovaIcons.play) { intents.openStart(nil) }
                }
                .frame(maxWidth: .infinity)
            }
        } else {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 10) {
                    TeamButtons {
                        RunovaButton(text: "Start a team", icon: RunovaIcons.play) { intents.openStart(nil) }
                        RunovaButton(text: "History", kind: .soft, icon: RunovaIcons.history) { intents.openLog(nil) }
                    }
                    if let words = teams.unsent { TeamUnsent(words: words, intents: intents) }
                    part("Going on", teams.runs.filter { !$0.over })
                    part("Before", teams.runs.filter(\.over))
                }
                .padding(16)
            }
        }
    }

    @ViewBuilder private func part(_ title: String, _ runs: [TeamRunRow]) -> some View {
        if !runs.isEmpty {
            RunovaSectionTitle(text: title).padding(.top, 4).accessibilityAddTraits(.isHeader)
            ForEach(runs, id: \.id) { run in TeamRunCard(run: run) { intents.open(run.id) } }
        }
    }
}

private struct TeamRunCard: View {
    let run: TeamRunRow
    let onTap: () -> Void
    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: onTap) {
            VStack(alignment: .leading, spacing: 8) {
                RunovaText(run.title, style: RunovaType.title, maxLines: 2)
                BoardFlow(spacing: 8, lineSpacing: 4) {
                    TeamStatusBadge(status: run.status)
                    RunovaText("\(run.project) · \(run.when)", style: RunovaType.small, color: palette.mutedForeground)
                }
                if let waiting = run.waitingLabel {
                    HStack(spacing: 6) {
                        RunovaIcon(glyph: RunovaIcons.notifications, size: 13, color: palette.warning)
                        RunovaText(waiting, style: RunovaType.labelStrong, color: palette.warning)
                    }
                }
                VStack(alignment: .leading, spacing: 5) {
                    GeometryReader { geometry in
                        ZStack(alignment: .leading) {
                            Capsule().fill(palette.foreground.opacity(0.1))
                            Capsule()
                                .fill(run.over ? palette.foreground.opacity(0.35) : palette.primary)
                                .frame(width: geometry.size.width * CGFloat(run.percent) / 100)
                        }
                    }
                    .frame(height: 5)
                    RunovaText(run.progressLabel, style: RunovaType.small, color: palette.mutedForeground)
                }
                RunovaText(run.meta, style: RunovaType.small, color: palette.mutedForeground)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(14)
            .runovaGlass()
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

// MARK: - What is open

enum TeamPage { case task, log, start, run }

/// What is drawn over the tabs, in the order the core leaves it again.
func openTeamPage(_ teams: TeamsScreen) -> TeamPage? {
    if teams.openTask != nil { return .task }
    if teams.log != nil { return .log }
    if teams.start != nil { return .start }
    return teams.openRun == nil ? nil : .run
}

struct TeamsOverlay: View {
    let view: AppView
    let intents: TeamIntents

    var body: some View {
        Group {
            switch openTeamPage(view.teams) {
            case .task: TeamTaskScreen(teams: view.teams, busy: view.busy, error: view.error, intents: intents)
            case .log:
                if let log = view.teams.log { TeamLogScreen(log: log, error: view.error, intents: intents) }
            case .start:
                if let start = view.teams.start {
                    TeamStartScreen(
                        start: start, projects: view.projects, busy: view.busy, error: view.error, intents: intents)
                }
            case .run: TeamRunScreen(view: view, intents: intents)
            case nil: EmptyView()
            }
        }
        .accessibilityAction(.escape, intents.back)
    }
}

/// A page with a list on it, and what went wrong over its bottom.
struct TeamPageBody<Content: View>: View {
    let error: String?
    @ViewBuilder let content: () -> Content

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 12, content: content)
                .padding(14)
                .padding(.bottom, 14)
        }
        .scrollDismissesKeyboard(.interactively)
        .overlay(alignment: .bottom) {
            if let error { BoardProblemBar(text: error).padding(12) }
        }
    }
}

// MARK: - One run

private struct TeamRunScreen: View {
    let view: AppView
    let intents: TeamIntents

    var body: some View {
        let run = view.teams.run
        RunovaScreen(title: run?.row.title ?? "Team", subtitle: run?.row.project, onBack: intents.back) {
            if let run {
                TeamPageBody(error: view.error) { list(run) }
            } else {
                LoadingRows()
            }
        }
    }

    @ViewBuilder private func list(_ run: TeamRunView) -> some View {
        TeamRunHead(run: run, intents: intents)
        if let words = view.teams.unsent { TeamUnsent(words: words, intents: intents) }
        ForEach(run.cards, id: \.id) { card in
            TeamCard(card: card, head: run.head.name, busy: view.busy, intents: intents)
        }
        if !run.timeline.rows.isEmpty {
            RunovaCard(padding: 12) {
                TeamTimeline(
                    timeline: run.timeline, onTerminal: intents.openTerminal,
                    onTask: { intents.openTask(run.row.id, $0) })
            }
        }
        TeamTitle(text: "Tasks", detail: run.row.progressLabel)
        ForEach(run.tasks, id: \.id) { task in
            TeamTaskCard(task: task) { intents.openTask(run.row.id, task.id) }
        }
        // A run from the past keeps its tasks and its log, and not what was said.
        if run.canWrite || !run.head.talk.isEmpty || run.head.summary != nil {
            TeamTitle(text: run.head.name, detail: run.head.status, live: run.head.live)
            if let summary = run.head.summary { RunovaText(summary) }
            ForEach(run.head.talk, id: \.id) { TeamBubble(line: $0) }
            if !run.feed.isEmpty { TeamFeed(lines: run.feed) }
            if run.canWrite { TeamCompose(head: run.head.name, intents: intents) }
        }
    }
}

private struct TeamRunHead: View {
    let run: TeamRunView
    let intents: TeamIntents
    @Environment(\.palette) private var palette

    /// What waits below has its own button for going on, with more to choose from.
    private var pausedBelow: Bool {
        run.cards.contains { card in
            if case .paused = card.kind { return true }
            return false
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            BoardFlow(spacing: 8, lineSpacing: 6) {
                TeamStatusBadge(status: run.row.status)
                RunovaText("\(run.row.when) · \(run.row.meta)", style: RunovaType.small, color: palette.mutedForeground)
            }
            if let goal = run.goal { RunovaText(goal) }
            TeamButtons {
                if run.canPause { RunovaButton(text: "Pause", kind: .soft, action: intents.pause) }
                if run.canResume, !pausedBelow {
                    RunovaButton(text: "Go on", icon: RunovaIcons.play) { intents.resume(false) }
                }
                if run.canStop {
                    RunovaButton(text: "Stop", kind: .soft, icon: RunovaIcons.stop, action: intents.stop)
                }
                RunovaButton(text: "Log", kind: .soft, icon: RunovaIcons.history) { intents.openLog(run.row.id) }
            }
        }
    }
}

// MARK: - What waits for the user

private struct TeamCard: View {
    let card: TeamCardView
    let head: String
    let busy: Bool
    let intents: TeamIntents
    @Environment(\.palette) private var palette

    var body: some View {
        switch card.kind {
        case .plan(let together, let why, let tasks):
            TeamPlanCard(
                card: card, together: together, why: why, tasks: tasks, head: head, busy: busy, intents: intents)
        case .question(let options):
            TeamQuestionCard(card: card, options: options, busy: busy, intents: intents)
        case .session(let task, let terminal, let canStartAgain):
            TeamWaiting(
                tone: card.tone, icon: RunovaIcons.terminal, title: card.title, description: card.description
            ) {
                TeamButtons {
                    if let terminal {
                        RunovaButton(text: "Open terminal", icon: RunovaIcons.terminal) {
                            intents.openTerminal(terminal)
                        }
                    }
                    if canStartAgain {
                        RunovaButton(text: "Start again", kind: .soft, icon: RunovaIcons.refresh) {
                            intents.retry(task, "")
                        }
                    }
                }
            }
        case .paused(let action, let withoutTests):
            TeamWaiting(tone: card.tone, icon: RunovaIcons.clock, title: card.title, description: card.description) {
                detail
                TeamButtons {
                    RunovaButton(text: action, enabled: !busy, icon: RunovaIcons.play) { intents.resume(false) }
                    if withoutTests {
                        RunovaButton(text: "Go on without checking tests", kind: .soft, enabled: !busy) {
                            intents.resume(true)
                        }
                    }
                }
            }
        case .ready(let action, let refused):
            TeamWaiting(tone: card.tone, icon: RunovaIcons.deploy, title: card.title, description: card.description) {
                if refused, let reason = card.detail { BoardProblemBar(text: reason) } else { detail }
                TeamButtons { RunovaButton(text: action, enabled: !busy, icon: RunovaIcons.deploy, action: intents.land) }
            }
        }
    }

    @ViewBuilder private var detail: some View {
        if let text = card.detail { RunovaText(text, style: RunovaType.small, color: palette.mutedForeground) }
    }
}

private struct TeamQuestionCard: View {
    let card: TeamCardView
    let options: [String]
    let busy: Bool
    let intents: TeamIntents
    @State private var text = ""

    private func send() {
        let words = teamTrimmed(text)
        guard !words.isEmpty else { return }
        intents.answer(card.id, words)
        text = ""
    }

    var body: some View {
        TeamWaiting(tone: card.tone, icon: RunovaIcons.comment, title: card.title, description: card.description) {
            if let question = card.detail { RunovaText(question) }
            // One under the other, since an option can be a whole sentence and a thumb needs room.
            if !options.isEmpty {
                VStack(spacing: 8) {
                    ForEach(options, id: \.self) { option in
                        TeamAnswerOption(text: option, enabled: !busy) { intents.answer(card.id, option) }
                    }
                }
            }
            HStack(spacing: 8) {
                RunovaTextField(
                    value: $text, placeholder: options.isEmpty ? "Your answer" : "Or say it yourself",
                    label: "Your answer"
                )
                .submitLabel(.send)
                .onSubmit(send)
                RunovaButton(text: "Answer", enabled: !teamTrimmed(text).isEmpty && !busy, action: send)
            }
        }
    }
}

/// An answer to choose. It is read to its end, however long it is.
private struct TeamAnswerOption: View {
    let text: String
    let enabled: Bool
    let action: () -> Void
    @Environment(\.palette) private var palette

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 22)
        Button(action: action) {
            RunovaText(
                text, style: RunovaType.labelStrong, color: palette.foreground.opacity(enabled ? 0.9 : 0.5),
                alignment: .center
            )
            .padding(.horizontal, 18)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(shape.fill(palette.foreground.opacity(0.06)))
            .overlay(shape.strokeBorder(palette.foreground.opacity(0.1), lineWidth: 1))
            .contentShape(shape)
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
    }
}

private struct TeamPlanCard: View {
    let card: TeamCardView
    let together: String?
    let why: String?
    let tasks: [TeamPlanTask]
    let head: String
    let busy: Bool
    let intents: TeamIntents
    @State private var changing = false
    @State private var note = ""
    @Environment(\.palette) private var palette

    var body: some View {
        TeamWaiting(tone: card.tone, icon: RunovaIcons.checklist, title: card.title, description: card.description) {
            if let together {
                VStack(alignment: .leading, spacing: 2) {
                    RunovaText(together, style: RunovaType.labelStrong)
                    if let why { RunovaText(why, style: RunovaType.small, color: palette.mutedForeground) }
                }
            }
            VStack(alignment: .leading, spacing: 0) {
                ForEach(tasks, id: \.id) { task in
                    if task.id != tasks.first?.id {
                        Rectangle().fill(palette.foreground.opacity(0.07)).frame(height: 1)
                    }
                    row(task)
                }
            }
            if changing {
                RunovaTextArea(value: $note, placeholder: "What should change", minHeight: 64)
                TeamButtons {
                    RunovaButton(
                        text: "Send to \(head)", enabled: !teamTrimmed(note).isEmpty && !busy, icon: RunovaIcons.send
                    ) {
                        intents.rejectPlan(teamTrimmed(note))
                        note = ""
                        changing = false
                    }
                    RunovaButton(text: "Cancel", kind: .ghost) { changing = false }
                }
            } else {
                TeamButtons {
                    RunovaButton(
                        text: "Approve plan", enabled: !busy, icon: RunovaIcons.check, action: intents.approve)
                    RunovaButton(text: "Ask for changes", kind: .soft, icon: RunovaIcons.edit) { changing = true }
                }
            }
        }
    }

    private func row(_ task: TeamPlanTask) -> some View {
        let after = task.after.map { $0.prefix(1).uppercased() + $0.dropFirst() }
        let reasons = [after, task.why].compactMap { $0 }.joined(separator: ". ")
        return VStack(alignment: .leading, spacing: 2) {
            RunovaText("\(task.id) \(task.title)", style: RunovaType.labelStrong)
            if !reasons.isEmpty { RunovaText(reasons, style: RunovaType.small, color: palette.mutedForeground) }
            RunovaText(task.who, style: RunovaType.small, color: palette.foreground.opacity(0.8))
        }
        .padding(.vertical, 9)
        .accessibilityElement(children: .combine)
    }
}

// MARK: - The tasks and the talk

private struct TeamTaskCard: View {
    let task: TeamTaskRow
    let onTap: () -> Void
    @Environment(\.palette) private var palette

    private func fill(_ step: TeamStep, at index: Int) -> Color {
        let inks = [teamStageColor(.tests), teamStageColor(.build), teamStageColor(.review), palette.foreground]
        let ink = index < inks.count ? inks[index] : palette.foreground
        switch step {
        case .done: return ink
        case .now: return ink.opacity(0.5)
        case .next: return palette.foreground.opacity(0.1)
        case .skipped: return .clear
        }
    }

    var body: some View {
        Button(action: onTap) {
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .top, spacing: 10) {
                    VStack(alignment: .leading, spacing: 2) {
                        RunovaText(task.title, style: RunovaType.labelStrong)
                        RunovaText(
                            [task.id, task.who].filter { !$0.isEmpty }.joined(separator: " · "),
                            style: RunovaType.small, color: palette.mutedForeground)
                    }
                    Spacer(minLength: 0)
                    TeamStatusBadge(status: task.status)
                }
                if !task.steps.isEmpty {
                    HStack(spacing: 4) {
                        ForEach(Array(task.steps.enumerated()), id: \.offset) { index, step in
                            Capsule()
                                .fill(fill(step, at: index))
                                .overlay {
                                    if step == .skipped {
                                        Capsule().strokeBorder(palette.foreground.opacity(0.16), lineWidth: 1)
                                    }
                                }
                                .frame(height: 5)
                        }
                    }
                }
            }
            .padding(13)
            .runovaGlass()
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityValue(task.stepsLabel)
        .accessibilityAddTraits(.isButton)
    }
}

/// The last few lines of what the agents are doing.
private struct TeamFeed: View {
    let lines: [TeamFeedLine]
    @Environment(\.palette) private var palette

    var body: some View {
        let mono = RunovaTextStyle(
            size: 11, lineHeight: 16, weight: 400, tracking: 0, fontName: "JetBrainsMono-Regular")
        VStack(alignment: .leading, spacing: 4) {
            ForEach(Array(lines.enumerated()), id: \.offset) { _, one in
                HStack(spacing: 7) {
                    RunovaText(one.source, style: mono, color: palette.primary, maxLines: 1).fixedSize()
                    RunovaText(one.line, style: mono, color: palette.mutedForeground, maxLines: 1)
                    Spacer(minLength: 0)
                }
            }
        }
        .padding(10)
        .background(RoundedRectangle(cornerRadius: 12).fill(palette.foreground.opacity(0.04)))
    }
}

private struct TeamBubble: View {
    let line: TeamTalkLine
    @Environment(\.palette) private var palette

    var body: some View {
        let under = [line.by, line.when] + (line.waiting ? ["not read yet"] : [])
        VStack(alignment: line.mine ? .trailing : .leading, spacing: 3) {
            RunovaText(line.text)
                .padding(.horizontal, 13)
                .padding(.vertical, 9)
                .background(
                    RoundedRectangle(cornerRadius: 16)
                        .fill(line.mine ? palette.primary.opacity(0.15) : palette.foreground.opacity(0.07)))
            RunovaText(under.joined(separator: " · "), style: RunovaType.caption, color: palette.mutedForeground)
                .padding(.horizontal, 5)
        }
        .frame(maxWidth: 300, alignment: line.mine ? .trailing : .leading)
        .frame(maxWidth: .infinity, alignment: line.mine ? .trailing : .leading)
        .accessibilityElement(children: .combine)
    }
}

private struct TeamCompose: View {
    let head: String
    let intents: TeamIntents
    @State private var text = ""
    @Environment(\.palette) private var palette

    private func send() {
        let words = teamTrimmed(text)
        guard !words.isEmpty else { return }
        intents.message(words)
        text = ""
    }

    var body: some View {
        HStack(spacing: 8) {
            RunovaTextField(value: $text, placeholder: "Tell \(head) something", label: "Message to \(head)")
                .submitLabel(.send)
                .onSubmit(send)
            BoardIconButton(
                icon: RunovaIcons.send, label: "Send to \(head)", ink: palette.primaryForeground,
                fill: palette.primary.opacity(teamTrimmed(text).isEmpty ? 0.45 : 1), action: send)
        }
    }
}
