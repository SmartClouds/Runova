package com.runovahq.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.BadgeTone
import com.runovahq.app.design.ButtonKind
import com.runovahq.app.design.ChipTone
import com.runovahq.app.design.RunovaBadge
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaChip
import com.runovahq.app.design.RunovaEmptyState
import com.runovahq.app.design.RunovaIconButton
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaListRow
import com.runovahq.app.design.RunovaSectionTitle
import com.runovahq.app.design.RunovaSheet
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTextField
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import com.runovahq.app.design.runovaGlass
import uniffi.runova_ffi.GitAiKind
import uniffi.runova_ffi.GitBranchView
import uniffi.runova_ffi.GitScreen
import uniffi.runova_ffi.GitStashView
import uniffi.runova_ffi.GitWorktreeView

/** The Branches tab: a search, the branches under their headings, worktrees, then stashes. */
@Composable
internal fun BranchesTab(git: GitScreen, intents: GitIntents, onSheet: (GitSheet) -> Unit) {
    val colors = RunovaTheme.colors
    LazyColumn(
        Modifier.fillMaxSize().testTag("git-branches"),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 24.dp),
    ) {
        item(key = "search") {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                RunovaTextField(
                    git.branchQuery,
                    intents.searchBranches,
                    "Search branches",
                    Modifier.weight(1f),
                    icon = RunovaIcons.Search,
                )
                RunovaButton("New branch", { onSheet(GitSheet.NewBranch) }, icon = RunovaIcons.Add)
            }
        }
        if (git.branchGroups.isEmpty() && git.branchQuery.isNotBlank()) {
            item(key = "no-match") {
                RunovaEmptyState(
                    RunovaIcons.Search,
                    "No branch matches “${git.branchQuery}”",
                    "Look for part of its name, or make it with New branch.",
                    tone = BadgeTone.Neutral,
                )
            }
        }
        git.branchGroups.forEach { group ->
            item(key = "g/${group.title}") {
                RunovaSectionTitle(group.title, Modifier.padding(top = 16.dp, bottom = 4.dp))
            }
            items(group.branches, key = { "b/${group.title}/${it.name}" }) { branch ->
                BranchRow(branch, intents, onMore = { onSheet(GitSheet.Branch(branch.name)) })
            }
        }
        item(key = "wt-title") {
            Row(Modifier.fillMaxWidth().padding(top = 20.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                RunovaSectionTitle("Worktrees", Modifier.weight(1f))
                if (git.worktrees.any { it.missing }) {
                    RunovaChip("Clear gone ones", intents.pruneWorktrees, icon = RunovaIcons.Eraser)
                }
            }
        }
        if (git.worktrees.isEmpty()) {
            item(key = "no-wt") {
                RunovaText(
                    "Worktrees let you work on two branches at once. Start one from New branch.",
                    style = RunovaType.small,
                    color = colors.mutedForeground,
                )
            }
        }
        items(git.worktrees, key = { "w/${it.id}" }) { worktree ->
            WorktreeRow(worktree, intents, onRemove = { onSheet(GitSheet.Worktree(worktree.id)) })
        }
        item(key = "stash-title") {
            RunovaSectionTitle("Stashes", Modifier.padding(top = 20.dp, bottom = 4.dp))
        }
        if (git.stashes.isEmpty()) {
            item(key = "no-stash") {
                RunovaText("Nothing is stashed.", style = RunovaType.small, color = colors.mutedForeground)
            }
        }
        items(git.stashes, key = { "s/${it.reference}" }) { StashRow(it, intents) }
    }
}

@Composable
private fun BranchRow(branch: GitBranchView, intents: GitIntents, onMore: () -> Unit) {
    RunovaListRow(
        title = branch.name,
        detail = branch.detail.ifEmpty { null },
        icon = if (branch.local) RunovaIcons.Git else RunovaIcons.Cloud,
        iconTone = if (branch.current) BadgeTone.Primary else BadgeTone.Neutral,
        onClick = if (branch.current) null else ({ intents.checkout(branch.name) }),
        trailing = {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                when {
                    branch.current -> RunovaBadge("Current", BadgeTone.Primary, dot = true)
                    branch.isDefault -> RunovaBadge("Default")
                }
                RunovaIconButton(RunovaIcons.History, "History of ${branch.name}", { intents.showHistory(branch.name) })
                RunovaIconButton(RunovaIcons.More, "More for ${branch.name}", onMore)
            }
        },
    )
}

@Composable
private fun WorktreeRow(worktree: GitWorktreeView, intents: GitIntents, onRemove: () -> Unit) {
    val colors = RunovaTheme.colors
    Column(Modifier.padding(vertical = 4.dp).fillMaxWidth().runovaGlass(RoundedCornerShape(14.dp))) {
        RunovaListRow(
            title = worktree.title,
            detail = worktree.folder,
            icon = if (worktree.missing) RunovaIcons.Warning else RunovaIcons.FolderOpen,
            iconTone = if (worktree.missing) BadgeTone.Warning else BadgeTone.Primary,
            flat = true,
            trailing = {
                RunovaIconButton(RunovaIcons.Trash, "Remove ${worktree.folder}", onRemove, tint = colors.destructive)
            },
        )
        RunovaText(
            worktree.detail,
            Modifier.padding(start = 16.dp, end = 16.dp, bottom = if (worktree.canMerge) 4.dp else 12.dp),
            RunovaType.small,
            if (worktree.missing) colors.warning else colors.mutedForeground,
        )
        if (worktree.canMerge) {
            val base = worktree.base.orEmpty()
            Row(
                Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, bottom = 10.dp, top = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                RunovaChip("Merge into $base", { intents.mergeWorktree(worktree.id) }, icon = RunovaIcons.Commit, tone = ChipTone.Primary)
                RunovaChip("Bring in $base", { intents.updateWorktree(worktree.id) }, icon = RunovaIcons.Pull)
            }
        }
    }
}

@Composable
internal fun StashRow(stash: GitStashView, intents: GitIntents) {
    // The actions get their own line, so a stash's message is not cut short to make room for them.
    Column(Modifier.padding(vertical = 4.dp).fillMaxWidth().runovaGlass(RoundedCornerShape(14.dp))) {
        RunovaListRow(
            title = stash.message,
            detail = stash.reference,
            icon = RunovaIcons.Stash,
            flat = true,
            onClick = { intents.openStash(stash.reference) },
        )
        Row(
            Modifier.fillMaxWidth().padding(start = 12.dp, end = 4.dp, bottom = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            RunovaChip("Apply", { intents.stashApply(stash.reference) })
            RunovaChip("Pop", { intents.stashPop(stash.reference) }, icon = RunovaIcons.Pull)
            Spacer(Modifier.weight(1f))
            RunovaIconButton(RunovaIcons.Trash, "Drop ${stash.reference}", { intents.stashDrop(stash.reference) }, tint = RunovaTheme.colors.destructive)
        }
    }
}

/** A new branch, here or in a worktree of its own. */
@Composable
internal fun NewBranchSheet(git: GitScreen, intents: GitIntents, onClose: () -> Unit) {
    var name by remember { mutableStateOf("") }
    val asking = LocalGitTools.current.ai?.let { it.kind == GitAiKind.BRANCH && it.loading } == true
    val base = git.branches.firstOrNull { it.isDefault }?.name
    TakeAiAnswer(GitAiKind.BRANCH, { name = it }, intents.aiTaken)
    BackHandler(onBack = onClose)
    RunovaSheet("New branch", onClose) {
        RunovaText(
            "A branch starts from where you are now. In a worktree it starts from ${base ?: "the default branch"} in a folder of its own, so this checkout stays as it is.",
            style = RunovaType.small,
            color = RunovaTheme.colors.mutedForeground,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            RunovaTextField(name, { name = it }, "Branch name", Modifier.weight(1f), icon = RunovaIcons.Git)
            AiButton(asking, "Suggest a branch name", intents.suggestBranch, intents.cancelAi)
        }
        AiNote(GitAiKind.BRANCH)
        RunovaButton(
            "Create branch",
            onClick = {
                intents.createBranch(name.trim())
                onClose()
            },
            Modifier.fillMaxWidth(),
            enabled = name.isNotBlank(),
            icon = RunovaIcons.Add,
        )
        RunovaButton(
            "Create in a new worktree",
            onClick = {
                intents.createWorktree(name.trim(), base)
                onClose()
            },
            Modifier.fillMaxWidth(),
            kind = ButtonKind.Soft,
            enabled = name.isNotBlank(),
            icon = RunovaIcons.FolderOpen,
        )
    }
}

/** What can be done with one branch, and renaming it in place. */
@Composable
internal fun BranchSheet(branch: GitBranchView, intents: GitIntents, onClose: () -> Unit) {
    var renaming by remember { mutableStateOf(false) }
    var name by remember { mutableStateOf(branch.name) }
    var onRemote by remember { mutableStateOf(false) }
    BackHandler(onBack = onClose)
    RunovaSheet(branch.name, onClose) {
        if (renaming) {
            RunovaTextField(name, { name = it }, "New name", icon = RunovaIcons.Edit)
            if (branch.remote) ToggleRow("Rename it on the remote too", onRemote) { onRemote = it }
            RunovaButton(
                "Rename branch",
                onClick = {
                    intents.renameBranch(branch.name, name.trim(), onRemote)
                    onClose()
                },
                Modifier.fillMaxWidth(),
                enabled = name.isNotBlank() && name.trim() != branch.name,
                icon = RunovaIcons.Edit,
            )
            return@RunovaSheet
        }
        RunovaText(branch.detail, style = RunovaType.small, color = RunovaTheme.colors.mutedForeground)
        fun act(run: () -> Unit) = { run(); onClose() }
        Column(Modifier.fillMaxWidth().runovaGlass(RoundedCornerShape(14.dp))) {
            if (!branch.current) {
                SheetRow("Switch to ${branch.name}", RunovaIcons.Git, act { intents.checkout(branch.name) })
            }
            if (branch.local) SheetRow("Rename", RunovaIcons.Edit, onClick = { renaming = true })
            if (branch.local && !branch.current && branch.worktree == null) {
                SheetRow("Open in a new worktree", RunovaIcons.FolderOpen, act { intents.createWorktree(branch.name, null) })
            }
            if (branch.remote && !branch.isDefault) {
                SheetRow("Make it the default", RunovaIcons.Star, act { intents.setDefaultBranch(branch.name) })
            }
            SheetRow("Show its history", RunovaIcons.History, act { intents.showHistory(branch.name) })
        }
        if (branch.local && !branch.current && !branch.isDefault) {
            Column(Modifier.fillMaxWidth().runovaGlass(RoundedCornerShape(14.dp))) {
                SheetRow("Delete", RunovaIcons.Trash, act { intents.deleteBranch(branch.name, false) }, danger = true)
                if (branch.remote) {
                    SheetRow("Delete here and on the remote", RunovaIcons.Trash, act { intents.deleteBranch(branch.name, true) }, danger = true)
                }
            }
        }
    }
}

/** Removing a worktree, with its branch or without. The core asks again with what is lost. */
@Composable
internal fun WorktreeSheet(worktree: GitWorktreeView, intents: GitIntents, onClose: () -> Unit) {
    BackHandler(onBack = onClose)
    RunovaSheet("Remove ${worktree.folder}", onClose) {
        RunovaText(
            "The folder goes. Anything in it that is not committed goes with it.",
            style = RunovaType.small,
            color = RunovaTheme.colors.mutedForeground,
        )
        val branch = worktree.branch
        Column(Modifier.fillMaxWidth().runovaGlass(RoundedCornerShape(14.dp))) {
            if (branch != null) {
                SheetRow("Keep the branch $branch", RunovaIcons.Git, { intents.removeWorktree(worktree.id, false); onClose() })
                SheetRow("Remove $branch too", RunovaIcons.Trash, { intents.removeWorktree(worktree.id, true); onClose() }, danger = true)
            } else {
                SheetRow("Remove the worktree", RunovaIcons.Trash, { intents.removeWorktree(worktree.id, false); onClose() }, danger = true)
            }
        }
    }
}

@Composable
private fun SheetRow(text: String, icon: String, onClick: () -> Unit, danger: Boolean = false) {
    RunovaListRow(
        title = text,
        icon = icon,
        iconTone = if (danger) BadgeTone.Danger else BadgeTone.Neutral,
        onClick = onClick,
        flat = true,
    )
}

/** Keeps a sheet's place when its branch or worktree is gone from the list. */
@Composable
internal fun BranchesSheet(sheet: GitSheet, git: GitScreen, intents: GitIntents, onClose: () -> Unit) {
    when (sheet) {
        GitSheet.NewBranch -> NewBranchSheet(git, intents, onClose)
        is GitSheet.Branch -> git.branches.firstOrNull { it.name == sheet.name }?.let { BranchSheet(it, intents, onClose) }
            ?: Box {}
        is GitSheet.Worktree -> git.worktrees.firstOrNull { it.id == sheet.id }?.let { WorktreeSheet(it, intents, onClose) }
            ?: Box {}
        else -> {}
    }
}
