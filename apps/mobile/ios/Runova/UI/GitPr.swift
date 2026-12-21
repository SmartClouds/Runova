import SwiftUI

/// A branch's pull request, or the form to open one, as the Git section's last tab: its checks,
/// review threads, merging and cleaning up after.
struct PrTab: View {
    let pr: GitPrView
    let intents: GitIntents

    @State private var title = ""
    @State private var body_ = ""
    @State private var draft = false
    @State private var comment = ""
    @Environment(\.palette) private var palette
    @Environment(\.openURL) private var openURL

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if pr.loading {
                LoadingRows().frame(maxHeight: .infinity, alignment: .top)
            } else {
                ScrollView { content.padding(16) }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .onChange(of: pr.suggestion) { suggestion in
            guard let suggestion else { return }
            title = suggestion.title
            body_ = suggestion.body
            intents.prSuggestionTaken()
        }
        .onChange(of: pr.review) { text in
            guard let text else { return }
            comment = text
            intents.prReviewTaken()
        }
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let note = pr.note { RunovaText(note, style: RunovaType.small, color: palette.warning) }
            if let error = pr.error { RunovaText(error, style: RunovaType.small, color: palette.destructive) }
            if let result = pr.mergeResult { PrMergeResult(result: result, merging: pr.merging, intents: intents) }
            if let info = pr.pr { existing(info) }
            if pr.canCreate { form }
            if let link = pr.fallbackUrl, let url = URL(string: link) {
                RunovaChip(text: pr.finishLabel, icon: RunovaIcons.external, tone: .primary) { openURL(url) }
            }
        }
    }

    @ViewBuilder private func existing(_ info: GitPrInfoView) -> some View {
        PrSummary(info: info, openLabel: pr.openLabel)
        if info.canCleanUp { PrCleanUp(info: info, merging: pr.merging, intents: intents) }
        if !info.checks.isEmpty {
            PrSectionHead(title: "Checks", detail: info.checksLabel)
            VStack(spacing: 0) {
                ForEach(Array(info.checks.enumerated()), id: \.offset) { _, check in PrCheckRow(check: check) }
            }
            .runovaGlass(radius: 14)
        }
        PrThreads(info: info, intents: intents)
        if info.isOpen { PrMergeCard(info: info, merging: pr.merging, intents: intents) }
        PrSectionHead(title: "Comment", detail: nil)
        RunovaButton(
            text: pr.reviewing ? "Stop" : "Review with AI", kind: pr.reviewing ? .danger : .tint,
            icon: pr.reviewing ? RunovaIcons.stop : RunovaIcons.sparkles, wide: true,
            action: pr.reviewing ? intents.cancelPrAi : intents.reviewPr
        )
        if pr.reviewing {
            RunovaText("The AI on this computer is reading the changes.", style: RunovaType.small, color: palette.primary)
        }
        if let note = pr.reviewNote, !comment.isEmpty {
            RunovaText(note, style: RunovaType.small, color: palette.mutedForeground)
        }
        RunovaTextArea(value: $comment, placeholder: "Say something to everyone on it", minHeight: 110)
        RunovaButton(
            text: "Post as a comment", kind: .soft,
            enabled: !comment.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
            icon: RunovaIcons.comment, wide: true
        ) { intents.postReview(comment) }
    }

    @ViewBuilder private var form: some View {
        RunovaText("\(pr.branchLabel) into \(pr.base), \(pr.aheadLabel)", style: RunovaType.small, color: palette.mutedForeground)
        if pr.dirty {
            RunovaText("You have uncommitted changes that won't be included.", style: RunovaType.small, color: palette.warning)
        }
        RunovaButton(
            text: pr.suggesting ? "Stop" : "Write it with AI", kind: pr.suggesting ? .danger : .tint,
            icon: pr.suggesting ? RunovaIcons.stop : RunovaIcons.sparkles, wide: true,
            action: pr.suggesting ? intents.cancelPrAi : intents.suggestPr
        )
        RunovaTextField(value: $title, placeholder: "Title", icon: RunovaIcons.edit)
        RunovaTextArea(value: $body_, placeholder: "What changed and why", minHeight: 120)
        HStack {
            RunovaText("Open as a draft", style: RunovaType.label)
            Spacer(minLength: 0)
            RunovaToggle(isOn: draft, label: "Open as a draft") { draft = $0 }
        }
        RunovaButton(
            text: pr.createLabel, enabled: !title.trimmingCharacters(in: .whitespaces).isEmpty && !pr.suggesting,
            icon: RunovaIcons.git, wide: true
        ) { intents.createPr(title.trimmingCharacters(in: .whitespaces), body_, draft) }
    }
}

private struct PrSectionHead: View {
    let title: String
    let detail: String?

    @Environment(\.palette) private var palette

    var body: some View {
        HStack {
            RunovaSectionTitle(text: title)
            Spacer(minLength: 8)
            if let detail, !detail.isEmpty {
                RunovaText(detail, style: RunovaType.small, color: palette.mutedForeground)
            }
        }
        .padding(.top, 8)
    }
}

private func stateTone(_ label: String) -> BadgeTone {
    switch label {
    case "Merged": return .success
    case "Closed": return .danger
    case "Draft": return .neutral
    default: return .primary
    }
}

private func reviewTone(_ label: String) -> BadgeTone {
    switch label {
    case "Approved": return .success
    case "Changes requested": return .danger
    default: return .warning
    }
}

private struct PrSummary: View {
    let info: GitPrInfoView
    let openLabel: String

    @Environment(\.palette) private var palette
    @Environment(\.openURL) private var openURL

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                RunovaBadge(text: info.stateLabel, tone: stateTone(info.stateLabel), dot: true)
                if let label = info.reviewLabel { RunovaBadge(text: label, tone: reviewTone(label)) }
                Spacer(minLength: 0)
                RunovaText(info.numberLabel, style: RunovaType.small, color: palette.mutedForeground)
            }
            RunovaText(info.title, style: RunovaType.title)
            if !info.head.isEmpty {
                HStack(spacing: 6) {
                    RunovaIcon(glyph: RunovaIcons.git, size: 13, color: palette.primary)
                    RunovaText(info.head, style: RunovaType.small, maxLines: 1)
                    RunovaIcon(glyph: RunovaIcons.right, size: 11, color: palette.mutedForeground)
                    RunovaText(info.base, style: RunovaType.small, maxLines: 1)
                }
            }
            RunovaText(info.meta, style: RunovaType.small, color: info.checksFailed ? palette.destructive : palette.mutedForeground)
            if let label = info.unresolvedLabel { RunovaText(label, style: RunovaType.small, color: palette.warning) }
            if let url = URL(string: info.url) {
                RunovaChip(text: openLabel, icon: RunovaIcons.external) { openURL(url) }
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .runovaGlass()
    }
}

private struct PrCheckRow: View {
    let check: GitPrCheckView

    @Environment(\.palette) private var palette
    @Environment(\.openURL) private var openURL

    private var look: (glyph: String, word: String, color: Color) {
        switch check.state {
        case .failed: return (RunovaIcons.error, "failed", palette.destructive)
        case .running: return (RunovaIcons.clock, "still running", palette.warning)
        case .passed: return (RunovaIcons.success, "passed", palette.primary)
        case .other: return (RunovaIcons.minus, "finished", palette.mutedForeground)
        }
    }

    var body: some View {
        let row = HStack(spacing: 10) {
            RunovaIcon(glyph: look.glyph, size: 15, color: look.color, label: "\(check.name) \(look.word)")
            RunovaText(check.name, style: RunovaType.label, maxLines: 1)
            Spacer(minLength: 0)
            if check.url != nil { RunovaIcon(glyph: RunovaIcons.external, size: 12, color: palette.mutedForeground) }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 11)
        .contentShape(Rectangle())
        if let link = check.url, let url = URL(string: link) {
            Button { openURL(url) } label: { row }.buttonStyle(.plain)
        } else {
            row
        }
    }
}

private struct PrThreads: View {
    let info: GitPrInfoView
    let intents: GitIntents

    @State private var showResolved = false

    var body: some View {
        if !info.openThreads.isEmpty || !info.resolvedThreads.isEmpty {
            PrSectionHead(title: "Review threads", detail: info.threadsLabel)
            ForEach(info.openThreads, id: \.id) { PrThreadCard(thread: $0, intents: intents) }
            if !info.resolvedThreads.isEmpty {
                RunovaChip(
                    text: showResolved ? "Hide resolved" : "Show \(info.resolvedThreads.count) resolved",
                    icon: RunovaIcons.doneAll
                ) { showResolved.toggle() }
                if showResolved {
                    ForEach(info.resolvedThreads, id: \.id) { PrThreadCard(thread: $0, intents: intents) }
                }
            }
        }
    }
}

private struct PrThreadCard: View {
    let thread: GitPrThreadView
    let intents: GitIntents

    @State private var reply = ""
    @Environment(\.palette) private var palette

    private var canSend: Bool { !reply.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                RunovaIcon(glyph: RunovaIcons.fileCode, size: 13, color: thread.resolved ? palette.mutedForeground : palette.primary)
                RunovaText(
                    thread.place, style: RunovaType.small,
                    color: thread.resolved ? palette.mutedForeground : palette.foreground, maxLines: 1)
                Spacer(minLength: 0)
                if thread.outdated { RunovaBadge(text: "Outdated", tone: .warning) }
                if thread.resolved { RunovaBadge(text: "Resolved", tone: .success) }
            }
            ForEach(Array(thread.comments.enumerated()), id: \.offset) { _, comment in
                HStack(alignment: .top, spacing: 10) {
                    RunovaAvatar(
                        initials: String(comment.author.prefix(2)).uppercased(),
                        tone: comment.author.unicodeScalars.reduce(0) { $0 + Int($1.value) }, size: 26)
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 6) {
                            RunovaText(comment.author, style: RunovaType.label)
                            RunovaText(comment.ago, style: RunovaType.caption, color: palette.mutedForeground)
                        }
                        RunovaText(comment.body, style: RunovaType.small)
                    }
                    Spacer(minLength: 0)
                }
            }
            if thread.resolved {
                RunovaChip(text: "Open again", icon: RunovaIcons.undo) { intents.prResolveThread(thread.id, false) }
            } else {
                HStack(spacing: 6) {
                    RunovaTextField(
                        value: $reply,
                        placeholder: thread.comments.first.map { "Reply to \($0.author)" } ?? "Reply")
                    RunovaIconButton(icon: RunovaIcons.send, label: "Send the reply", tint: palette.primary, enabled: canSend) {
                        intents.prReply(thread.id, reply.trimmingCharacters(in: .whitespacesAndNewlines))
                        reply = ""
                    }
                }
                RunovaChip(text: "Resolve", icon: RunovaIcons.check, tone: .primary) { intents.prResolveThread(thread.id, true) }
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .runovaGlass(radius: 14)
    }
}

private struct PrNoteLine: View {
    let text: String
    let glyph: String
    let color: Color

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            RunovaIcon(glyph: glyph, size: 13, color: color).padding(.top, 2)
            RunovaText(text, style: RunovaType.small, color: color)
        }
    }
}

private struct PrMergeCard: View {
    let info: GitPrInfoView
    let merging: Bool
    let intents: GitIntents

    @State private var method: String?
    @State private var cleanup = true
    @Environment(\.palette) private var palette

    private var chosen: String { method ?? info.methods.first?.key ?? "" }
    private var held: Bool { cleanup && info.cleanupNote != nil }

    var body: some View {
        PrSectionHead(title: "Merge", detail: nil)
        VStack(alignment: .leading, spacing: 12) {
            if !info.blockers.isEmpty || !info.warnings.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(info.blockers, id: \.self) { PrNoteLine(text: $0, glyph: RunovaIcons.ban, color: palette.destructive) }
                    ForEach(info.warnings, id: \.self) { PrNoteLine(text: $0, glyph: RunovaIcons.warning, color: palette.warning) }
                }
            }
            if info.canMarkReady {
                RunovaButton(
                    text: "Mark ready for review", kind: .tint, enabled: !merging, icon: RunovaIcons.doneAll, wide: true,
                    action: intents.prMarkReady)
            }
            VStack(spacing: 6) {
                ForEach(info.methods, id: \.key) { option in
                    let on = option.key == chosen
                    Button { method = option.key } label: {
                        HStack(spacing: 10) {
                            if on {
                                RunovaIcon(glyph: RunovaIcons.success, size: 16, color: palette.primary)
                            } else {
                                Circle().strokeBorder(palette.mutedForeground, lineWidth: 1.5).frame(width: 16, height: 16)
                            }
                            VStack(alignment: .leading, spacing: 1) {
                                RunovaText(option.label, style: RunovaType.label)
                                RunovaText(option.detail, style: RunovaType.caption, color: palette.mutedForeground)
                            }
                            Spacer(minLength: 0)
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 10)
                        .overlay(
                            RoundedRectangle(cornerRadius: 12)
                                .strokeBorder(on ? palette.primary : palette.border, lineWidth: 1))
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
            HStack {
                VStack(alignment: .leading, spacing: 1) {
                    RunovaText("Clean up after", style: RunovaType.label)
                    RunovaText("Switch to \(info.base), pull it, delete the branch", style: RunovaType.caption, color: palette.mutedForeground)
                }
                Spacer(minLength: 8)
                RunovaToggle(isOn: cleanup, label: "Clean up after the merge") { cleanup = $0 }
            }
            if cleanup, let note = info.cleanupNote {
                PrNoteLine(text: note, glyph: RunovaIcons.warning, color: palette.warning)
            }
            RunovaButton(
                text: "Merge \(info.numberLabel)", enabled: info.canMerge && !merging && !held && !chosen.isEmpty,
                icon: RunovaIcons.git, wide: true
            ) { intents.prMerge(chosen, cleanup) }
            if merging { RunovaText("Merging…", style: RunovaType.small, color: palette.primary) }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .runovaGlass(radius: 14)
    }
}

private struct PrCleanUp: View {
    let info: GitPrInfoView
    let merging: Bool
    let intents: GitIntents

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            RunovaText("Still on \(info.head)", style: RunovaType.label)
            RunovaText(
                "It's merged. Switch to \(info.base), pull it and delete \(info.head) here.",
                style: RunovaType.small, color: palette.mutedForeground)
            if let note = info.cleanupNote { PrNoteLine(text: note, glyph: RunovaIcons.warning, color: palette.warning) }
            RunovaButton(
                text: "Clean up", kind: .tint, enabled: !merging && info.cleanupNote == nil, icon: RunovaIcons.eraser,
                wide: true, action: intents.prCleanUp)
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .runovaGlass(radius: 14)
    }
}

private struct PrMergeResult: View {
    let result: GitPrMergeResultView
    let merging: Bool
    let intents: GitIntents

    @Environment(\.palette) private var palette

    var body: some View {
        let tint = !result.merged ? palette.destructive : (result.ok ? palette.primary : palette.warning)
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                RunovaIcon(glyph: result.ok ? RunovaIcons.success : RunovaIcons.warning, size: 18, color: tint)
                RunovaText(result.title, style: RunovaType.label)
                Spacer(minLength: 0)
                RunovaIconButton(icon: RunovaIcons.close, label: "Put the result away", action: intents.prMergeResultSeen)
            }
            ForEach(Array(result.steps.enumerated()), id: \.offset) { _, step in
                HStack(alignment: .top, spacing: 10) {
                    RunovaIcon(
                        glyph: step.ok ? RunovaIcons.check : RunovaIcons.close, size: 14,
                        color: step.ok ? palette.primary : palette.destructive
                    )
                    .padding(.top, 2)
                    VStack(alignment: .leading, spacing: 1) {
                        RunovaText(step.label, style: RunovaType.small)
                        RunovaText(step.message, style: RunovaType.caption, color: palette.mutedForeground)
                    }
                }
            }
            if result.canRetryCleanup {
                RunovaButton(
                    text: "Clean up again", kind: .tint, enabled: !merging, icon: RunovaIcons.`repeat`, wide: true,
                    action: intents.prCleanUp)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .runovaGlass(radius: 14)
    }
}
