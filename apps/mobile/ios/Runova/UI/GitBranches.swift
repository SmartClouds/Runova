import SwiftUI

private func trimmed(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

/// The Branches tab: a search, the branches under their headings, worktrees, then stashes.
struct BranchesTab: View {
    let git: GitScreen
    let intents: GitIntents
    let onSheet: (GitSheet) -> Void

    @Environment(\.palette) private var palette

    private var query: Binding<String> {
        Binding(get: { git.branchQuery }, set: { intents.searchBranches($0) })
    }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 8) {
                    RunovaTextField(value: query, placeholder: "Search branches", icon: RunovaIcons.search)
                    RunovaButton(text: "New branch", icon: RunovaIcons.add) { onSheet(.newBranch) }
                }
                if git.branchGroups.isEmpty && !trimmed(git.branchQuery).isEmpty {
                    RunovaEmptyState(
                        icon: RunovaIcons.search, title: "No branch matches “\(git.branchQuery)”",
                        detail: "Look for part of its name, or make it with New branch.", tone: .neutral)
                }
                ForEach(git.branchGroups, id: \.title) { group in
                    RunovaSectionTitle(text: group.title)
                        .padding(.top, 16)
                        .padding(.bottom, 4)
                    ForEach(group.branches, id: \.name) { branch in
                        BranchRow(branch: branch, intents: intents) { onSheet(.branch(branch.name)) }
                    }
                }
                HStack {
                    RunovaSectionTitle(text: "Worktrees")
                    Spacer(minLength: 0)
                    if git.worktrees.contains(where: { $0.missing }) {
                        RunovaChip(text: "Clear gone ones", icon: RunovaIcons.eraser, action: intents.pruneWorktrees)
                    }
                }
                .padding(.top, 20)
                .padding(.bottom, 4)
                if git.worktrees.isEmpty {
                    RunovaText(
                        "Worktrees let you work on two branches at once. Start one from New branch.",
                        style: RunovaType.small, color: palette.mutedForeground)
                }
                ForEach(git.worktrees, id: \.id) { worktree in
                    WorktreeRow(worktree: worktree, intents: intents) { onSheet(.worktree(worktree.id)) }
                }
                RunovaSectionTitle(text: "Stashes")
                    .padding(.top, 20)
                    .padding(.bottom, 4)
                if git.stashes.isEmpty {
                    RunovaText("Nothing is stashed.", style: RunovaType.small, color: palette.mutedForeground)
                }
                ForEach(git.stashes, id: \.reference) { StashRow(stash: $0, intents: intents) }
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 24)
        }
    }
}

private struct BranchRow: View {
    let branch: GitBranchView
    let intents: GitIntents
    let onMore: () -> Void

    var body: some View {
        HStack(spacing: 2) {
            RunovaListRow(
                title: branch.name, detail: branch.detail.isEmpty ? nil : branch.detail,
                icon: branch.local ? RunovaIcons.git : RunovaIcons.cloud,
                iconTone: branch.current ? .primary : .neutral, flat: true,
                onTap: branch.current ? nil : { intents.checkout(branch.name) })
            if branch.current {
                RunovaBadge(text: "Current", tone: .primary, dot: true)
            } else if branch.isDefault {
                RunovaBadge(text: "Default")
            }
            RunovaIconButton(icon: RunovaIcons.history, label: "History of \(branch.name)") {
                intents.showHistory(branch.name)
            }
            RunovaIconButton(icon: RunovaIcons.more, label: "More for \(branch.name)", action: onMore)
        }
        .padding(.trailing, 8)
        .rowCard()
    }
}

private struct WorktreeRow: View {
    let worktree: GitWorktreeView
    let intents: GitIntents
    let onRemove: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 4) {
                RunovaListRow(
                    title: worktree.title, detail: worktree.folder,
                    icon: worktree.missing ? RunovaIcons.warning : RunovaIcons.folderOpen,
                    iconTone: worktree.missing ? .warning : .primary, flat: true)
                RunovaIconButton(
                    icon: RunovaIcons.trash, label: "Remove \(worktree.folder)", tint: palette.destructive,
                    action: onRemove)
            }
            .padding(.trailing, 8)
            RunovaText(
                worktree.detail, style: RunovaType.small,
                color: worktree.missing ? palette.warning : palette.mutedForeground
            )
            .padding(.horizontal, 16)
            .padding(.bottom, worktree.canMerge ? 4 : 12)
            if worktree.canMerge, let base = worktree.base {
                HStack(spacing: 6) {
                    RunovaChip(text: "Merge into \(base)", icon: RunovaIcons.commit, tone: .primary) {
                        intents.mergeWorktree(worktree.id)
                    }
                    RunovaChip(text: "Bring in \(base)", icon: RunovaIcons.pull) {
                        intents.updateWorktree(worktree.id)
                    }
                }
                .padding(.horizontal, 12)
                .padding(.top, 4)
                .padding(.bottom, 10)
            }
        }
        .rowCard()
    }
}

struct StashRow: View {
    let stash: GitStashView
    let intents: GitIntents

    @Environment(\.palette) private var palette

    // The actions get their own line, so a stash's message is not cut short to make room for them.
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            RunovaListRow(
                title: stash.message, detail: stash.reference, icon: RunovaIcons.stash, flat: true,
                onTap: { intents.openStash(stash.reference) })
            HStack(spacing: 6) {
                RunovaChip(text: "Apply") { intents.stashApply(stash.reference) }
                RunovaChip(text: "Pop", icon: RunovaIcons.pull) { intents.stashPop(stash.reference) }
                Spacer(minLength: 0)
                RunovaIconButton(icon: RunovaIcons.trash, label: "Drop \(stash.reference)", tint: palette.destructive) {
                    intents.stashDrop(stash.reference)
                }
            }
            .padding(.leading, 12)
            .padding(.trailing, 4)
            .padding(.bottom, 8)
        }
        .rowCard()
    }
}

/// A new branch, here or in a worktree of its own.
private struct NewBranchSheet: View {
    let git: GitScreen
    let intents: GitIntents
    let onClose: () -> Void

    @State private var name = ""
    @Environment(\.palette) private var palette
    @Environment(\.gitTools) private var tools

    private var base: String? { git.branches.first(where: { $0.isDefault })?.name }

    var body: some View {
        RunovaSheet(title: "New branch", onClose: onClose) {
            RunovaText(
                "A branch starts from where you are now. In a worktree it starts from \(base ?? "the default branch") in a folder of its own, so this checkout stays as it is.",
                style: RunovaType.small, color: palette.mutedForeground)
            HStack(spacing: 8) {
                RunovaTextField(value: $name, placeholder: "Branch name", icon: RunovaIcons.git)
                AiButton(
                    loading: tools.ai?.kind == .branch && tools.ai?.loading == true,
                    label: "Suggest a branch name", onAsk: intents.suggestBranch, onStop: intents.cancelAi)
            }
            AiNote(kind: .branch)
            RunovaButton(text: "Create branch", enabled: !trimmed(name).isEmpty, icon: RunovaIcons.add, wide: true) {
                intents.createBranch(trimmed(name))
                onClose()
            }
            RunovaButton(
                text: "Create in a new worktree", kind: .soft, enabled: !trimmed(name).isEmpty,
                icon: RunovaIcons.folderOpen, wide: true
            ) {
                intents.createWorktree(trimmed(name), base)
                onClose()
            }
        }
        .takingAiAnswer(tools, kind: .branch, into: $name, onTaken: intents.aiTaken)
    }
}

/// What can be done with one branch, and renaming it in place.
private struct BranchSheet: View {
    let branch: GitBranchView
    let intents: GitIntents
    let onClose: () -> Void

    @State private var renaming = false
    @State private var name: String
    @State private var onRemote = false
    @Environment(\.palette) private var palette

    init(branch: GitBranchView, intents: GitIntents, onClose: @escaping () -> Void) {
        self.branch = branch
        self.intents = intents
        self.onClose = onClose
        _name = State(initialValue: branch.name)
    }

    private func act(_ run: @escaping () -> Void) -> () -> Void {
        { run(); onClose() }
    }

    var body: some View {
        RunovaSheet(title: branch.name, onClose: onClose) {
            if renaming {
                RunovaTextField(value: $name, placeholder: "New name", icon: RunovaIcons.edit)
                if branch.remote {
                    ToggleRow(label: "Rename it on the remote too", isOn: onRemote) { onRemote = $0 }
                }
                RunovaButton(
                    text: "Rename branch", enabled: !trimmed(name).isEmpty && trimmed(name) != branch.name,
                    icon: RunovaIcons.edit, wide: true
                ) {
                    intents.renameBranch(branch.name, trimmed(name), onRemote)
                    onClose()
                }
            } else {
                RunovaText(branch.detail, style: RunovaType.small, color: palette.mutedForeground)
                VStack(spacing: 0) {
                    if !branch.current {
                        SheetRow(text: "Switch to \(branch.name)", icon: RunovaIcons.git, action: act { intents.checkout(branch.name) })
                    }
                    if branch.local {
                        SheetRow(text: "Rename", icon: RunovaIcons.edit) { renaming = true }
                    }
                    if branch.local && !branch.current && branch.worktree == nil {
                        SheetRow(
                            text: "Open in a new worktree", icon: RunovaIcons.folderOpen,
                            action: act { intents.createWorktree(branch.name, nil) })
                    }
                    if branch.remote && !branch.isDefault {
                        SheetRow(
                            text: "Make it the default", icon: RunovaIcons.star,
                            action: act { intents.setDefaultBranch(branch.name) })
                    }
                    SheetRow(text: "Show its history", icon: RunovaIcons.history, action: act { intents.showHistory(branch.name) })
                }
                .modifier(RunovaGlass())
                if branch.local && !branch.current && !branch.isDefault {
                    VStack(spacing: 0) {
                        SheetRow(
                            text: "Delete", icon: RunovaIcons.trash, danger: true,
                            action: act { intents.deleteBranch(branch.name, false) })
                        if branch.remote {
                            SheetRow(
                                text: "Delete here and on the remote", icon: RunovaIcons.trash, danger: true,
                                action: act { intents.deleteBranch(branch.name, true) })
                        }
                    }
                    .modifier(RunovaGlass())
                }
            }
        }
    }
}

/// Removing a worktree, with its branch or without. The core asks again with what is lost.
private struct WorktreeSheet: View {
    let worktree: GitWorktreeView
    let intents: GitIntents
    let onClose: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        RunovaSheet(title: "Remove \(worktree.folder)", onClose: onClose) {
            RunovaText(
                "The folder goes. Anything in it that is not committed goes with it.",
                style: RunovaType.small, color: palette.mutedForeground)
            VStack(spacing: 0) {
                if let branch = worktree.branch {
                    SheetRow(text: "Keep the branch \(branch)", icon: RunovaIcons.git) {
                        intents.removeWorktree(worktree.id, false)
                        onClose()
                    }
                    SheetRow(text: "Remove \(branch) too", icon: RunovaIcons.trash, danger: true) {
                        intents.removeWorktree(worktree.id, true)
                        onClose()
                    }
                } else {
                    SheetRow(text: "Remove the worktree", icon: RunovaIcons.trash, danger: true) {
                        intents.removeWorktree(worktree.id, false)
                        onClose()
                    }
                }
            }
            .modifier(RunovaGlass())
        }
    }
}

private struct SheetRow: View {
    let text: String
    let icon: String
    var danger = false
    let action: () -> Void

    var body: some View {
        RunovaListRow(title: text, icon: icon, iconTone: danger ? .danger : .neutral, flat: true, onTap: action)
    }
}

/// The sheet for a branch or a worktree, or nothing once it is gone from the list.
struct BranchesSheet: View {
    let sheet: GitSheet
    let git: GitScreen
    let intents: GitIntents
    let onClose: () -> Void

    var body: some View {
        switch sheet {
        case .newBranch:
            NewBranchSheet(git: git, intents: intents, onClose: onClose)
        case .branch(let name):
            if let branch = git.branches.first(where: { $0.name == name }) {
                BranchSheet(branch: branch, intents: intents, onClose: onClose)
            }
        case .worktree(let id):
            if let worktree = git.worktrees.first(where: { $0.id == id }) {
                WorktreeSheet(worktree: worktree, intents: intents, onClose: onClose)
            }
        default:
            EmptyView()
        }
    }
}
