import SwiftUI
import UIKit

/// A branch's history: its last 12 weeks as a strip, then its commits on a line, newest first.
struct HistoryTab: View {
    let history: GitHistoryView?
    let state: GitStateView
    let intents: GitIntents

    @Environment(\.palette) private var palette

    var body: some View {
        if let history, !(history.loading && history.commits.isEmpty) {
            if let problem = history.problem, history.commits.isEmpty {
                RunovaEmptyState(
                    icon: RunovaIcons.history, title: "The history can't be read", detail: problem, tone: .warning)
            } else {
                list(history)
            }
        } else {
            LoadingRows()
        }
    }

    private func list(_ history: GitHistoryView) -> some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                if !history.current {
                    HStack(spacing: 10) {
                        RunovaIcon(glyph: RunovaIcons.git, size: 15, color: palette.primary)
                        RunovaText("History of \(history.branch)", style: RunovaType.labelStrong, maxLines: 1)
                        Spacer(minLength: 0)
                        if let branch = state.branch {
                            RunovaChip(text: "Show \(branch)") { intents.showHistory(nil) }
                        }
                    }
                    .padding(.leading, 14)
                    .padding(.trailing, 8)
                    .padding(.vertical, 8)
                    .runovaGlass(radius: 16)
                    .padding(.bottom, 10)
                }
                if let activity = history.activity {
                    ActivityCard(activity: activity)
                }
                RunovaSectionTitle(text: "Commits")
                    .padding(.top, 14)
                    .padding(.bottom, 6)
                ForEach(Array(history.commits.enumerated()), id: \.element.hash) { index, commit in
                    CommitRow(
                        commit: commit, first: index == 0,
                        last: index == history.commits.count - 1 && !history.more
                    ) { intents.openCommit(commit.hash) }
                }
                Group {
                    if history.more {
                        RunovaButton(
                            text: history.loadingMore ? "Reading older commits…" : "Show older commits", kind: .soft,
                            enabled: !history.loadingMore, icon: RunovaIcons.history, action: intents.historyMore)
                    } else if !history.commits.isEmpty {
                        RunovaText("That's the first commit.", style: RunovaType.small, color: palette.mutedForeground)
                    }
                }
                .frame(maxWidth: .infinity)
                .padding(.top, 14)
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 24)
        }
    }
}

/// Twelve weeks of commits, a column a week and a square a day, brighter the busier.
private struct ActivityCard: View {
    let activity: GitActivityView

    @Environment(\.palette) private var palette

    private func fill(_ level: UInt8) -> Color {
        level == 0 ? palette.foreground.opacity(0.06) : palette.primary.opacity(0.2 + 0.2 * Double(level))
    }

    var body: some View {
        let levels = Array(activity.levels)
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                RunovaText(activity.label, style: RunovaType.labelStrong)
                Spacer(minLength: 0)
                RunovaText("12 weeks", style: RunovaType.small, color: palette.mutedForeground)
            }
            Canvas { context, size in
                let weeks = (levels.count + 6) / 7
                let gap: CGFloat = 3
                let width = (size.width - gap * CGFloat(weeks - 1)) / CGFloat(weeks)
                let height = (size.height - gap * 6) / 7
                for (day, level) in levels.enumerated() {
                    let rect = CGRect(
                        x: CGFloat(day / 7) * (width + gap), y: CGFloat(day % 7) * (height + gap), width: width,
                        height: height)
                    context.fill(Path(roundedRect: rect, cornerRadius: 2.5), with: .color(fill(level)))
                }
            }
            .frame(height: 84)
            .accessibilityLabel(activity.label)
            HStack(spacing: 4) {
                RunovaText("Less", style: RunovaType.caption, color: palette.mutedForeground)
                ForEach(0..<5) { level in
                    RoundedRectangle(cornerRadius: 2).fill(fill(UInt8(level))).frame(width: 9, height: 9)
                }
                RunovaText("More", style: RunovaType.caption, color: palette.mutedForeground)
            }
        }
        .padding(14)
        .runovaGlass(radius: 18)
    }
}

/// A commit on the branch's line: a dot for each commit, a ring for a merge.
private struct CommitRow: View {
    let commit: GitCommitRowView
    let first: Bool
    let last: Bool
    let onTap: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: onTap) {
            HStack(alignment: .top, spacing: 0) {
                ZStack(alignment: .top) {
                    VStack(spacing: 0) {
                        Rectangle().fill(first ? .clear : palette.primary.opacity(0.35)).frame(width: 2, height: 22)
                        Rectangle().fill(last ? .clear : palette.primary.opacity(0.35)).frame(width: 2)
                    }
                    Circle()
                        .fill(commit.merge ? palette.background : palette.primary)
                        .overlay(Circle().stroke(palette.primary, lineWidth: 2))
                        .frame(width: 12, height: 12)
                        .padding(.top, 16)
                }
                .frame(width: 28)
                .frame(maxHeight: .infinity)
                VStack(alignment: .leading, spacing: 4) {
                    RunovaText(commit.subject, style: RunovaType.label, maxLines: 2)
                    HStack(spacing: 6) {
                        RunovaText(
                            "\(commit.author) · \(commit.when)", style: RunovaType.small,
                            color: palette.mutedForeground, maxLines: 1)
                        if commit.merge { RunovaBadge(text: "Merge") }
                        ForEach(commit.tags, id: \.self) { RunovaBadge(text: $0, tone: .primary) }
                    }
                }
                .padding(.leading, 6)
                .padding(.vertical, 10)
                Spacer(minLength: 8)
                RunovaText(commit.shortHash, style: RunovaType.mono, color: palette.mutedForeground)
                    .padding(.top, 12)
            }
            .padding(.trailing, 4)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

/// A commit or a stash in full: its message, who made it and when, and the files it touched.
struct CommitScreen: View {
    let commit: GitCommitView
    let intents: GitIntents

    @Environment(\.palette) private var palette

    var body: some View {
        RunovaScreen(
            title: commit.title,
            subtitle: commit.stash ?? (commit.when.isEmpty ? nil : commit.when),
            onBack: intents.closeCommit,
            trailing: {
                RunovaIconButton(icon: RunovaIcons.copy, label: "Copy the commit id") {
                    UIPasteboard.general.string = commit.hash
                }
            },
            content: {
                if commit.loading && commit.subject.isEmpty {
                    LoadingRows()
                    Spacer(minLength: 0)
                } else {
                    details
                }
            })
    }

    private var details: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                VStack(alignment: .leading, spacing: 8) {
                    RunovaText(commit.subject, style: RunovaType.title)
                    if !commit.body.isEmpty {
                        RunovaText(commit.body, style: RunovaType.body, color: palette.foreground.opacity(0.78))
                    }
                    if !commit.tags.isEmpty {
                        HStack(spacing: 6) {
                            ForEach(commit.tags, id: \.self) { RunovaBadge(text: $0, tone: .primary) }
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(16)
                .runovaGlass(radius: 18)
                WhoCard(commit: commit)
                if let reference = commit.stash {
                    HStack(spacing: 8) {
                        RunovaChip(text: "Apply", icon: RunovaIcons.check, tone: .primary) {
                            intents.stashApply(reference)
                        }
                        RunovaChip(text: "Pop", icon: RunovaIcons.pull) { intents.stashPop(reference) }
                        Spacer(minLength: 0)
                        RunovaIconButton(icon: RunovaIcons.trash, label: "Drop \(reference)", tint: palette.destructive) {
                            intents.stashDrop(reference)
                        }
                    }
                }
                HStack {
                    RunovaText(commit.filesLabel, style: RunovaType.labelStrong)
                    Spacer(minLength: 0)
                    RunovaDiffStat(additions: Int(commit.additions), deletions: Int(commit.deletions))
                }
                .padding(.top, 8)
                ForEach(commit.files, id: \.path) { file in
                    CommitFileRow(file: file) { intents.openCommitFile(file.path) }
                }
                if commit.loading { LoadingRows() }
                if commit.truncated {
                    RunovaText(
                        "Only the first files are sent to a phone. Open the commit in Runova on the computer for the rest.",
                        style: RunovaType.small, color: palette.mutedForeground)
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 12)
            .padding(.bottom, 24)
        }
    }
}

private struct WhoCard: View {
    let commit: GitCommitView

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 12) {
                Circle()
                    .fill(palette.primary.opacity(0.16))
                    .frame(width: 36, height: 36)
                    .overlay(
                        RunovaText(String(commit.author.prefix(1)).uppercased(), style: RunovaType.labelStrong, color: palette.primary))
                VStack(alignment: .leading, spacing: 0) {
                    RunovaText(commit.author, style: RunovaType.labelStrong, maxLines: 1)
                    if !commit.email.isEmpty {
                        RunovaText(commit.email, style: RunovaType.small, color: palette.mutedForeground, maxLines: 1)
                    }
                }
            }
            Fact(label: "Date", value: commit.date)
            Fact(label: "Commit", value: commit.shortHash, mono: true)
            ForEach(commit.parents, id: \.self) { parent in
                Fact(label: commit.parents.count > 1 ? "Parents" : "Parent", value: parent, mono: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .runovaGlass(radius: 18)
    }
}

private struct Fact: View {
    let label: String
    let value: String
    var mono = false

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 0) {
            RunovaText(label, style: RunovaType.small, color: palette.mutedForeground).frame(width: 72, alignment: .leading)
            RunovaText(value, style: mono ? RunovaType.mono : RunovaType.small)
        }
    }
}

private struct CommitFileRow: View {
    let file: GitCommitFileView
    let onTap: () -> Void

    @Environment(\.palette) private var palette

    /// What a status letter is called and its colour, as the changes list shows it.
    private var status: (label: String, tone: Color) {
        switch file.status {
        case "A": return ("Added", palette.success)
        case "D": return ("Deleted", palette.destructive)
        case "R": return ("Renamed", palette.primary)
        case "C": return ("Copied", palette.primary)
        case "T": return ("Type changed", palette.warning)
        default: return ("Modified", palette.warning)
        }
    }

    var body: some View {
        Button(action: onTap) {
            HStack(spacing: 10) {
                RunovaText(file.status, style: RunovaType.caption, color: status.tone)
                    .frame(width: 24, height: 24)
                    .background(status.tone.opacity(0.16), in: RoundedRectangle(cornerRadius: 7))
                    .accessibilityLabel(status.label)
                VStack(alignment: .leading, spacing: 0) {
                    RunovaText(file.name, style: RunovaType.label, maxLines: 1)
                    if let place = file.origPath.map({ "From \(($0 as NSString).lastPathComponent)" }) ?? file.folder {
                        RunovaText(place, style: RunovaType.small, color: palette.mutedForeground, maxLines: 1)
                    }
                }
                Spacer(minLength: 0)
                if file.binary {
                    RunovaBadge(text: "Binary")
                } else if file.additions + file.deletions > 0 {
                    RunovaDiffStat(additions: Int(file.additions), deletions: Int(file.deletions), blocks: false)
                }
                RunovaIcon(glyph: RunovaIcons.right, size: 12, color: palette.mutedForeground)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .runovaGlass(radius: 14)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}
