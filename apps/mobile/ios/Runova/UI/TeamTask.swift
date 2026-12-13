import SwiftUI

/// One task: who planned, tested, built and reviewed it, and what can still be done (E172).
struct TeamTaskScreen: View {
    let teams: TeamsScreen
    let busy: Bool
    let error: String?
    let intents: TeamIntents

    var body: some View {
        let task = teams.task
        RunovaScreen(title: task?.title ?? teams.openTask ?? "", subtitle: task?.id, onBack: intents.back) {
            if let task {
                TeamPageBody(error: error) { story(task) }
            } else {
                LoadingRows()
            }
        }
    }

    @ViewBuilder private func story(_ task: TeamTaskView) -> some View {
        TeamTaskHead(task: task, intents: intents)
        if let words = teams.unsent { TeamUnsent(words: words, intents: intents) }
        if task.canRetry { TeamStuck(task: task, busy: busy, intents: intents) }
        if !task.people.isEmpty {
            RunovaCard(padding: 14) {
                VStack(alignment: .leading, spacing: 12) {
                    ForEach(Array(task.people.enumerated()), id: \.offset) { _, line in TeamPerson(line: line) }
                    if let merged = task.merged {
                        TeamPerson(line: TeamPersonLine(label: "Merged", name: merged, pick: nil))
                    }
                }
            }
        }
        if !task.questions.isEmpty {
            TeamTitle(text: "Questions")
            ForEach(task.questions, id: \.id) { question in
                TeamQuestion(question: question, canCorrect: task.canCorrect, busy: busy, intents: intents)
            }
        }
        if !task.reviews.isEmpty {
            TeamTitle(text: "Reviews")
            ForEach(Array(task.reviews.enumerated()), id: \.offset) { _, review in TeamReview(review: review) }
        }
        if !task.decisions.isEmpty {
            TeamTitle(text: "Decisions")
            ForEach(Array(task.decisions.enumerated()), id: \.offset) { _, decision in
                TeamDecision(decision: decision)
            }
        }
        if task.canReopen { TeamReopen(task: task, busy: busy, intents: intents) }
    }
}

private struct TeamTaskHead: View {
    let task: TeamTaskView
    let intents: TeamIntents

    var body: some View {
        // Setting it aside has its place beside trying again, when it can be tried again.
        let aside = task.canSkip && !task.canRetry
        VStack(alignment: .leading, spacing: 10) {
            TeamStatusBadge(status: task.status)
            if let why = task.why { RunovaText(why) }
            if task.terminal != nil || aside {
                TeamButtons {
                    if let terminal = task.terminal {
                        RunovaButton(text: "Open terminal", kind: .soft, icon: RunovaIcons.terminal) {
                            intents.openTerminal(terminal)
                        }
                    }
                    if aside { TeamSetAside(task: task, intents: intents) }
                }
            }
        }
    }
}

private struct TeamSetAside: View {
    let task: TeamTaskView
    let intents: TeamIntents

    var body: some View {
        RunovaButton(text: "Set aside", kind: .soft, icon: RunovaIcons.ban) { intents.skip(task.id) }
    }
}

private struct TeamStuck: View {
    let task: TeamTaskView
    let busy: Bool
    let intents: TeamIntents
    @State private var note = ""

    var body: some View {
        TeamWaiting(tone: .warning, icon: RunovaIcons.warning, title: "This task can not go on by itself") {
            if let stuck = task.stuck { RunovaText(stuck) }
            RunovaTextArea(value: $note, placeholder: "What to do differently", minHeight: 44)
            TeamButtons {
                RunovaButton(text: "Try again", enabled: !busy, icon: RunovaIcons.refresh) {
                    intents.retry(task.id, teamTrimmed(note))
                }
                if task.canSkip { TeamSetAside(task: task, intents: intents) }
            }
        }
    }
}

/// Opens finished work again. What is wrong with it is asked first, or nobody would know.
private struct TeamReopen: View {
    let task: TeamTaskView
    let busy: Bool
    let intents: TeamIntents
    @State private var open = false
    @State private var note = ""

    var body: some View {
        if open {
            RunovaCard(padding: 14) {
                VStack(alignment: .leading, spacing: 10) {
                    RunovaTextArea(value: $note, placeholder: "What is wrong with it", minHeight: 64)
                    TeamButtons {
                        RunovaButton(
                            text: "Open again", enabled: !teamTrimmed(note).isEmpty && !busy, icon: RunovaIcons.undo
                        ) { intents.retry(task.id, teamTrimmed(note)) }
                        RunovaButton(text: "Cancel", kind: .ghost) { open = false }
                    }
                }
            }
        } else {
            RunovaButton(text: "Open again", kind: .soft, icon: RunovaIcons.undo) { open = true }
        }
    }
}

private struct TeamPerson: View {
    let line: TeamPersonLine
    @Environment(\.palette) private var palette

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            RunovaText(line.label, style: RunovaType.label, color: palette.mutedForeground)
                .frame(width: 104, alignment: .leading)
            VStack(alignment: .leading, spacing: 1) {
                RunovaText(line.name, style: RunovaType.labelStrong)
                if let pick = line.pick { RunovaText(pick, style: RunovaType.small, color: palette.mutedForeground) }
            }
            Spacer(minLength: 0)
        }
        .accessibilityElement(children: .combine)
    }
}

private struct TeamReview: View {
    let review: TeamReviewView
    @Environment(\.palette) private var palette

    var body: some View {
        RunovaCard(padding: 14) {
            VStack(alignment: .leading, spacing: 7) {
                HStack(spacing: 10) {
                    RunovaBadge(text: review.verdict, tone: review.accepted ? .success : .warning)
                    RunovaText("\(review.by) · \(review.when)", style: RunovaType.small, color: palette.mutedForeground)
                    Spacer(minLength: 0)
                }
                RunovaText(review.summary)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

private struct TeamQuestion: View {
    let question: TeamQuestionView
    let canCorrect: Bool
    let busy: Bool
    let intents: TeamIntents
    @State private var changing = false
    @State private var text = ""
    @Environment(\.palette) private var palette

    private func said(_ who: String, _ words: String, style: RunovaTextStyle = RunovaType.body) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            RunovaText(who, style: RunovaType.small, color: palette.mutedForeground)
            RunovaText(words, style: style)
        }
        .accessibilityElement(children: .combine)
    }

    var body: some View {
        RunovaCard(padding: 14) {
            VStack(alignment: .leading, spacing: 10) {
                said(
                    "\(question.by) asked", question.text,
                    style: RunovaTextStyle(size: 14, lineHeight: 20, weight: 600))
                ForEach(Array(question.answers.enumerated()), id: \.offset) { _, answer in
                    said("\(answer.by) \(answer.correction ? "changed the answer" : "answered")", answer.text)
                }
                if question.answers.isEmpty {
                    RunovaText("No answer yet.", style: RunovaType.small, color: palette.warning)
                } else if changing {
                    RunovaTextArea(value: $text, placeholder: "The new answer", minHeight: 44)
                    TeamButtons {
                        RunovaButton(
                            text: "Send", enabled: !teamTrimmed(text).isEmpty && !busy, icon: RunovaIcons.send
                        ) {
                            intents.answer(question.id, teamTrimmed(text))
                            text = ""
                            changing = false
                        }
                        RunovaButton(text: "Cancel", kind: .ghost) { changing = false }
                    }
                } else if canCorrect {
                    RunovaButton(text: "Change this answer", kind: .soft, icon: RunovaIcons.edit) { changing = true }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

private struct TeamDecision: View {
    let decision: TeamDecisionView
    @Environment(\.palette) private var palette

    var body: some View {
        RunovaCard(padding: 14) {
            VStack(alignment: .leading, spacing: 4) {
                RunovaText(decision.text, style: RunovaType.labelStrong)
                if let why = decision.why { RunovaText(why, style: RunovaType.small, color: palette.mutedForeground) }
                RunovaText(decision.by, style: RunovaType.small, color: palette.mutedForeground.opacity(0.8))
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
    }
}
