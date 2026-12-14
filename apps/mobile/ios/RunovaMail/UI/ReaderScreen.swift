import SwiftUI

/// A conversation, from its first letter to its last.
struct ReaderScreen: View {
    let reader: ReaderView
    let box: MailboxView
    let isBeside: Bool

    @State private var sheet: SortSheet?
    @Environment(\.core) private var core
    @Environment(\.palette) private var palette

    private var at: ThreadRef { ThreadRef(account: reader.account, thread: reader.thread) }

    private func button(_ icon: String, _ label: String, _ action: Action) -> some View {
        RoundButton(icon: icon, label: label, isPlain: true) {
            core.act(action: action, threads: [at], folder: nil, label: nil)
        }
    }

    private func step(_ icon: String, _ label: String, to thread: String?) -> some View {
        RoundButton(icon: icon, label: label, isPlain: true, isEnabled: thread != nil) {
            if let thread { core.openThread(at: ThreadRef(account: reader.account, thread: thread)) }
        }
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 0) {
                RoundButton(icon: isBeside ? RunovaIcons.close : RunovaIcons.back, label: isBeside ? "Close" : "Back") {
                    core.closeThread()
                }
                Spacer(minLength: 0)
                step(RunovaIcons.up, "Newer conversation", to: reader.newer)
                step(RunovaIcons.down, "Older conversation", to: reader.older)
                if !reader.letters.isEmpty { buttons }
            }
            .padding(.horizontal, 6)
            .frame(height: 56)
            RunovaIsland {
                // Another conversation starts at its own top.
                Conversation(reader: reader).id(at)
                if let letter = reader.answers {
                    AnswerBar(account: reader.account, letter: letter)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 10)
                }
            }
            .padding(.bottom, 6)
        }
        .sortSheets(
            $sheet,
            meant: Meant(
                threads: [at], labels: Set(reader.labels.map(\.id)), isUnread: false, isStarred: reader.isStarred),
            box: box, can: reader.can)
    }

    @ViewBuilder private var buttons: some View {
        let can = reader.can
        if can.archive { button(RunovaIcons.archive, "Archive", .archive) }
        if can.notSpam { button(RunovaIcons.inbox, "Not spam", .notSpam) }
        if can.restore { button(RunovaIcons.undo, "Put it back", .restore) }
        if can.trash { button(RunovaIcons.trash, "Move to the trash", .trash) }
        if can.delete { button(RunovaIcons.trash, "Delete for good", .delete) }
        RoundButton(icon: RunovaIcons.more, label: "More", isPlain: true) { sheet = .more }
    }
}

private struct Conversation: View {
    let reader: ReaderView

    @Environment(\.core) private var core

    var body: some View {
        if let problem = reader.problem, reader.letters.isEmpty {
            RunovaEmptyState(
                icon: RunovaIcons.warning, title: "It could not be opened", detail: problem, tone: .warning)
            Spacer(minLength: 0)
        } else if reader.isLoading && reader.letters.isEmpty {
            RowSkeletons(count: 3)
            Spacer(minLength: 0)
        } else {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    head
                    ForEach(reader.letters, id: \.id) { LetterCard(account: reader.account, card: $0, can: reader.can) }
                }
                .padding(.bottom, 12)
            }
        }
    }

    @ViewBuilder private var head: some View {
        HStack(alignment: .top, spacing: 0) {
            RunovaText(reader.subject, style: RunovaType.heading)
                .accessibilityAddTraits(.isHeader)
                .textSelection(.enabled)
                .padding(.vertical, 8)
            Spacer(minLength: 8)
            if reader.can.mark {
                Star(isOn: reader.isStarred) {
                    core.act(
                        action: reader.isStarred ? .unstar : .star,
                        threads: [ThreadRef(account: reader.account, thread: reader.thread)], folder: nil, label: nil)
                }
            }
        }
        .padding(.leading, 18)
        .padding(.trailing, 8)
        .padding(.top, 12)
        if !reader.labels.isEmpty {
            Flow(spacing: 6, lineSpacing: 6) {
                ForEach(reader.labels, id: \.id) { label in
                    Button {
                        core.closeThread()
                        core.openPlace(place: label.place)
                    } label: {
                        LabelChip(label: label)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 18)
            .padding(.bottom, 8)
        }
        if reader.elsewhere > 0 {
            RunovaChip(
                text: reader.elsewhere == 1 ? "1 more is elsewhere" : "\(reader.elsewhere) more are elsewhere",
                icon: RunovaIcons.history
            ) { core.showElsewhere() }
            .padding(.leading, 12)
            .padding(.bottom, 6)
        }
    }
}

/// The three ways to go on from the end of a conversation.
struct AnswerBar: View {
    let account: String
    let letter: String

    @Environment(\.core) private var core

    private func button(_ text: String, _ kind: ButtonKind, _ icon: String?, _ answer: AnswerKind) -> some View {
        RunovaButton(text: text, kind: kind, icon: icon, wide: true) {
            core.answer(account: account, message: letter, kind: answer)
        }
    }

    private func row(hasSigns: Bool) -> some View {
        HStack(spacing: 8) {
            button("Reply", .tint, hasSigns ? RunovaIcons.reply : nil, .reply)
            button("All", .soft, hasSigns ? RunovaIcons.replyAll : nil, .replyAll)
            button("Forward", .soft, hasSigns ? RunovaIcons.passOn : nil, .forward)
        }
    }

    var body: some View {
        // The words matter more than the signs where there is no room for both.
        ViewThatFits(in: .horizontal) {
            row(hasSigns: true).frame(minWidth: 330)
            row(hasSigns: false)
        }
        .frame(maxWidth: 520)
        .frame(maxWidth: .infinity)
    }
}
