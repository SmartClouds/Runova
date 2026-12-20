package com.runovahq.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.BadgeTone
import com.runovahq.app.design.ButtonKind
import com.runovahq.app.design.ChipTone
import com.runovahq.app.design.RunovaBadge
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaChip
import com.runovahq.app.design.RunovaDiffStat
import com.runovahq.app.design.RunovaEmptyState
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIconButton
import com.runovahq.app.design.RunovaIconTile
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaListRow
import com.runovahq.app.design.RunovaScreen
import com.runovahq.app.design.RunovaSectionTitle
import com.runovahq.app.design.RunovaSegmented
import com.runovahq.app.design.RunovaSheet
import com.runovahq.app.design.RunovaSnackbar
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTextArea
import com.runovahq.app.design.RunovaTextField
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaToggle
import com.runovahq.app.design.RunovaTokens
import com.runovahq.app.design.RunovaType
import com.runovahq.app.design.runovaGlass
import kotlinx.coroutines.delay
import uniffi.runova_ffi.AppView
import uniffi.runova_ffi.DiffLineKind
import uniffi.runova_ffi.DiffLineView
import uniffi.runova_ffi.GitAiKind
import uniffi.runova_ffi.GitBranchView
import uniffi.runova_ffi.GitDiffView
import uniffi.runova_ffi.GitFileAction
import uniffi.runova_ffi.GitFileView
import uniffi.runova_ffi.GitGroup
import uniffi.runova_ffi.GitGroupView
import uniffi.runova_ffi.GitScreen
import uniffi.runova_ffi.GitSelectionView
import uniffi.runova_ffi.GitStashView
import uniffi.runova_ffi.GitStateView
import uniffi.runova_ffi.GitTab
import uniffi.runova_ffi.GitTone

/** What the git screens can ask for. */
data class GitIntents(
    val showTab: (GitTab) -> Unit = {},
    val openDiff: (String, GitGroup) -> Unit = { _, _ -> },
    val closeDiff: () -> Unit = {},
    val stage: (List<String>) -> Unit = {},
    val unstage: (List<String>) -> Unit = {},
    val discard: (String, GitGroup) -> Unit = { _, _ -> },
    val toggleSelect: (String, GitGroup) -> Unit = { _, _ -> },
    val clearSelection: () -> Unit = {},
    val actOnSelection: (GitFileAction) -> Unit = {},
    val actOnGroup: (GitGroup, GitFileAction) -> Unit = { _, _ -> },
    val undoDiscard: () -> Unit = {},
    val dismissUndo: () -> Unit = {},
    val commit: (String, Boolean) -> Unit = { _, _ -> },
    val sync: () -> Unit = {},
    val fetch: () -> Unit = {},
    val pull: () -> Unit = {},
    val push: () -> Unit = {},
    val checkout: (String) -> Unit = {},
    val createBranch: (String) -> Unit = {},
    val deleteBranch: (String) -> Unit = {},
    val stashPush: (String?, Boolean, Boolean) -> Unit = { _, _, _ -> },
    val stashPop: (String) -> Unit = {},
    val stashApply: (String) -> Unit = {},
    val stashDrop: (String) -> Unit = {},
    val resolve: (String, String) -> Unit = { _, _ -> },
    val abort: () -> Unit = {},
    val openTags: () -> Unit = {},
    val closeTags: () -> Unit = {},
    val suggestTag: () -> Unit = {},
    val createTag: (String, String, Boolean) -> Unit = { _, _, _ -> },
    val suggestCommit: () -> Unit = {},
    val suggestBranch: () -> Unit = {},
    val aiTaken: () -> Unit = {},
    val cancelAi: () -> Unit = {},
    val resolveWithAi: (String) -> Unit = {},
    val deleteTag: (String) -> Unit = {},
    val suggestPr: () -> Unit = {},
    val prSuggestionTaken: () -> Unit = {},
    val createPr: (String, String, Boolean) -> Unit = { _, _, _ -> },
    val reviewPr: () -> Unit = {},
    val prReviewTaken: () -> Unit = {},
    val postReview: (String) -> Unit = {},
    val cancelPrAi: () -> Unit = {},
    val applyVersion: (String) -> Unit = {},
    val cancelVersion: () -> Unit = {},
    val versionToggle: (String) -> Unit = {},
    val closeVersion: () -> Unit = {},
)

/** The tabs on show, in order, with what each is called. */
private fun tabsOf(state: GitStateView): List<Pair<GitTab, String>> = listOf(
    GitTab.CHANGES to "Changes",
    GitTab.BRANCHES to "Branches",
    GitTab.PULL_REQUEST to state.changeLabel,
)

/** A sub-screen of git that replaces the whole device screen, or null for the normal tabs. */
@Composable
fun GitOverlay(view: AppView, intents: AppIntents): Boolean {
    view.gitTools.tags?.let {
        TagsScreen(it, view.error, view.gitMore.version, intents.git)
        return true
    }
    val diff = view.git.diff
    if (diff != null) {
        DiffScreen(diff, intents.git)
        return true
    }
    return false
}

/** The Git section: where the branch stands, then its changes, branches or pull request. */
@Composable
fun GitSection(view: AppView, intents: GitIntents) {
    val state = view.git.state
    when {
        view.selectedProject == null -> RunovaEmptyState(
            RunovaIcons.Git,
            "Choose a project",
            "Pick one in Projects to see its changes.",
        )
        state == null && view.git.loading -> LoadingRows()
        state == null -> RunovaEmptyState(RunovaIcons.Git, "No changes to show", "Nothing has loaded yet.")
        !state.isRepo -> RunovaEmptyState(
            RunovaIcons.Git,
            "Not a git repository",
            "This project's folder isn't tracked by git.",
        )
        else -> LoadedGit(view, state, intents)
    }
}

/** Kept for screens and tests that only show the changes. */
@Composable
fun GitChangesScreen(view: AppView, intents: GitIntents) = GitSection(view, intents)

@Composable
private fun LoadedGit(view: AppView, state: GitStateView, intents: GitIntents) {
    val git = view.git
    var sheet by remember { mutableStateOf<GitSheet?>(null) }
    val tabs = tabsOf(state)
    // The message the AI is writing belongs in the commit sheet, so it opens to show it, even
    // when it was closed while the AI was still at work.
    val ai = view.gitTools.ai?.takeIf { it.kind == GitAiKind.COMMIT }
    LaunchedEffect(ai?.loading, ai?.text, ai?.error) {
        if (ai != null && (ai.loading || ai.text != null || ai.error != null)) sheet = GitSheet.Commit
    }
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            GitHeader(state, git.working, intents, onStash = { sheet = GitSheet.Stash })
            RunovaSegmented(
                tabs.map { it.second },
                selected = tabs.indexOfFirst { it.first == git.tab }.coerceAtLeast(0),
                onSelect = { intents.showTab(tabs[it].first) },
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
            )
            Box(Modifier.weight(1f)) {
                when (git.tab) {
                    GitTab.BRANCHES -> BranchesTab(git, intents)
                    GitTab.PULL_REQUEST -> view.gitMore.pr?.let { PrTab(it, intents) } ?: LoadingRows()
                    else -> ChangesTab(state, git.selection, intents, onCommit = { sheet = GitSheet.Commit })
                }
            }
        }
        git.undo?.let { undo ->
            LaunchedEffect(undo.token) {
                delay(10_000)
                intents.dismissUndo()
            }
            // Above the commit button or the selection bar when one is showing, never over it.
            val barBelow = git.tab == GitTab.CHANGES && (git.selection != null || state.stagedCount > 0u)
            RunovaSnackbar(
                undo.label,
                Modifier.align(Alignment.BottomCenter).padding(start = 12.dp, end = 12.dp, bottom = if (barBelow) 76.dp else 12.dp),
                action = "Undo",
                onAction = intents.undoDiscard,
                onDismiss = intents.dismissUndo,
            )
        }
        when (sheet) {
            GitSheet.Commit -> CommitSheet(state, intents) { sheet = null }
            GitSheet.Stash -> StashSheet(intents) { sheet = null }
            null -> {}
        }
    }
}

private enum class GitSheet { Commit, Stash }

@Composable
private fun GitHeader(state: GitStateView, working: String?, intents: GitIntents, onStash: () -> Unit) {
    val colors = RunovaTheme.colors
    val idle = working == null
    Column(
        Modifier
            .padding(start = 16.dp, end = 16.dp, top = 14.dp, bottom = 6.dp)
            .fillMaxWidth()
            .runovaGlass()
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            RunovaIconTile(RunovaIcons.Git, BadgeTone.Primary, size = 40.dp)
            Column(
                Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(8.dp))
                    .combinedClickable(role = Role.Button, onClickLabel = "Branches") { intents.showTab(GitTab.BRANCHES) },
            ) {
                RunovaText(
                    state.branch ?: "Detached",
                    style = RunovaType.label.copy(fontWeight = FontWeight.SemiBold),
                    maxLines = 1,
                )
                RunovaText(
                    working?.let { "$it on the computer" } ?: state.syncDetail,
                    style = RunovaType.small,
                    color = if (working != null) colors.primary else colors.mutedForeground,
                    maxLines = 1,
                )
            }
            if (state.canSync) {
                RunovaButton(
                    working ?: state.syncLabel,
                    onClick = intents.sync,
                    enabled = idle,
                    icon = if (state.upstream == null) RunovaIcons.Push else RunovaIcons.Refresh,
                )
            }
        }
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            val guard = { action: () -> Unit -> { if (idle) action() } }
            if (state.hasRemote) {
                RunovaChip("Fetch", guard(intents.fetch), icon = RunovaIcons.Fetch)
                RunovaChip("Pull", guard(intents.pull), icon = RunovaIcons.Pull)
                RunovaChip("Push", guard(intents.push), icon = RunovaIcons.Push)
            }
            RunovaChip("Stash", onStash, icon = RunovaIcons.Stash)
            RunovaChip("Tags", intents.openTags, icon = RunovaIcons.Tag)
        }
    }
}

@Composable
private fun ChangesTab(state: GitStateView, selection: GitSelectionView?, intents: GitIntents, onCommit: () -> Unit) {
    val colors = RunovaTheme.colors
    if (selection != null) BackHandler(onBack = intents.clearSelection)
    Column(Modifier.fillMaxSize()) {
        LazyColumn(
            Modifier.weight(1f),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 6.dp, bottom = 96.dp),
        ) {
            state.operationLabel?.let { label ->
                item(key = "operation") { OperationBanner(label, intents.abort) }
            }
            state.groups.forEach { group ->
                item(key = "g/${group.title}") { GroupHeader(group, selection == null, intents) }
                items(state.files.filter { it.group == group.group }, key = { "${group.title}/${it.path}" }) {
                    FileRow(it, selection != null, intents)
                }
            }
            if (state.truncated) {
                item(key = "truncated") {
                    RunovaText(
                        "Only the first new files are listed. Open the project on the computer to see them all.",
                        Modifier.padding(top = 10.dp),
                        RunovaType.small,
                        colors.mutedForeground,
                    )
                }
            }
            if (state.files.isEmpty()) {
                item(key = "clean") {
                    RunovaEmptyState(RunovaIcons.Check, "Nothing to commit", "The working tree matches the last commit.", tone = BadgeTone.Success)
                }
            }
        }
        when {
            selection != null -> SelectionBar(selection, intents)
            state.stagedCount > 0u -> Box(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp)) {
                RunovaButton(state.commitLabel, onCommit, Modifier.fillMaxWidth(), icon = RunovaIcons.Commit)
            }
        }
    }
}

@Composable
private fun OperationBanner(label: String, onAbort: () -> Unit) {
    val colors = RunovaTheme.colors
    val shape = RoundedCornerShape(14.dp)
    Row(
        Modifier
            .padding(vertical = 6.dp)
            .fillMaxWidth()
            .clip(shape)
            .background(colors.warning.copy(alpha = 0.1f))
            .border(1.dp, colors.warning.copy(alpha = 0.25f), shape)
            .padding(12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        RunovaIcon(RunovaIcons.Warning, size = 15.dp, color = colors.warning)
        Column(Modifier.weight(1f)) {
            RunovaText(label, style = RunovaType.label.copy(fontWeight = FontWeight.SemiBold))
            RunovaText("Fix the conflicts below, or stop it.", style = RunovaType.small, color = colors.mutedForeground)
        }
        RunovaChip("Stop", onAbort, icon = RunovaIcons.Stop, tone = ChipTone.Danger)
    }
}

@Composable
private fun GroupHeader(group: GitGroupView, actions: Boolean, intents: GitIntents) {
    Row(
        Modifier.fillMaxWidth().padding(top = 16.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        RunovaSectionTitle(group.title)
        RunovaBadge(group.count.toString())
        Box(Modifier.weight(1f))
        if (actions) {
            if (group.canDiscard) {
                RunovaIconButton(
                    RunovaIcons.Eraser,
                    "Discard all ${group.title.lowercase()}",
                    { intents.actOnGroup(group.group, GitFileAction.DISCARD) },
                    tint = RunovaTheme.colors.destructive,
                )
            }
            val action = group.action
            val label = group.actionLabel
            if (action != null && label != null) {
                RunovaChip(
                    label,
                    { intents.actOnGroup(group.group, action) },
                    icon = if (action == GitFileAction.UNSTAGE) RunovaIcons.Minus else RunovaIcons.Add,
                )
            }
        }
    }
}

private fun toneOf(tone: GitTone): BadgeTone = when (tone) {
    GitTone.NEUTRAL -> BadgeTone.Neutral
    GitTone.PRIMARY -> BadgeTone.Primary
    GitTone.SUCCESS -> BadgeTone.Success
    GitTone.WARNING -> BadgeTone.Warning
    GitTone.DANGER -> BadgeTone.Danger
}

@Composable
private fun StatusTile(file: GitFileView) {
    val colors = RunovaTheme.colors
    val ink = when (file.tone) {
        GitTone.PRIMARY -> colors.primary
        GitTone.SUCCESS -> colors.success
        GitTone.WARNING -> colors.warning
        GitTone.DANGER -> colors.destructive
        GitTone.NEUTRAL -> colors.mutedForeground
    }
    val shape = RoundedCornerShape(10.dp)
    Box(
        Modifier
            .size(34.dp)
            .clip(shape)
            .background(if (file.selected) colors.primary else ink.copy(alpha = 0.13f))
            .semantics { contentDescription = file.statusLabel },
        contentAlignment = Alignment.Center,
    ) {
        if (file.selected) {
            RunovaIcon(RunovaIcons.Check, size = 14.dp, color = colors.primaryForeground)
        } else {
            BasicText(file.letter, style = RunovaType.mono.copy(color = ink, fontWeight = FontWeight.Bold))
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun FileRow(file: GitFileView, selecting: Boolean, intents: GitIntents) {
    val colors = RunovaTheme.colors
    val conflict = file.group == GitGroup.CONFLICT
    val shape = RoundedCornerShape(14.dp)
    val frame = Modifier
        .padding(vertical = 3.dp)
        .fillMaxWidth()
        .then(
            if (file.selected) {
                Modifier.clip(shape).background(colors.primary.copy(alpha = 0.1f)).border(1.dp, colors.primary.copy(alpha = 0.35f), shape)
            } else {
                Modifier.runovaGlass(shape)
            },
        )
        .semantics { selected = file.selected }
        .combinedClickable(
            onClick = {
                when {
                    selecting -> intents.toggleSelect(file.path, file.group)
                    !conflict -> intents.openDiff(file.path, file.group)
                }
            },
            onLongClick = if (conflict) null else ({ intents.toggleSelect(file.path, file.group) }),
            onLongClickLabel = "Select",
        )
        .padding(start = 10.dp, end = 4.dp, top = 9.dp, bottom = 9.dp)
    Column(frame, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            StatusTile(file)
            Column(Modifier.weight(1f)) {
                RunovaText(file.name, style = RunovaType.label.copy(fontWeight = FontWeight.SemiBold), maxLines = 1)
                val under = file.origPath?.let { file.statusLabel } ?: file.folder
                under?.let { RunovaText(it, style = RunovaType.small, color = colors.mutedForeground, maxLines = 1) }
            }
            when {
                file.binary -> RunovaBadge("Binary")
                file.additions != null || file.deletions != null ->
                    RunovaDiffStat((file.additions ?: 0u).toInt(), (file.deletions ?: 0u).toInt(), blocks = false)
            }
            if (!selecting) {
                when (file.group) {
                    GitGroup.STAGED -> RunovaIconButton(RunovaIcons.Minus, "Unstage ${file.name}", { intents.unstage(listOf(file.path)) })
                    GitGroup.UNSTAGED, GitGroup.UNTRACKED ->
                        RunovaIconButton(RunovaIcons.Add, "Stage ${file.name}", { intents.stage(listOf(file.path)) }, tint = colors.primary)
                    GitGroup.CONFLICT -> Box(Modifier.size(4.dp))
                }
            }
        }
        if (conflict) {
            Row(Modifier.padding(start = 44.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                RunovaChip("Mine", { intents.resolve(file.path, "ours") })
                RunovaChip("Theirs", { intents.resolve(file.path, "theirs") })
                FixConflictChip(file.path, intents)
            }
        }
    }
}

@Composable
private fun SelectionBar(selection: GitSelectionView, intents: GitIntents) {
    Row(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 10.dp)
            .runovaGlass(RoundedCornerShape(18.dp))
            .padding(start = 4.dp, end = 10.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        RunovaIconButton(RunovaIcons.Close, "Clear the selection", intents.clearSelection)
        RunovaText(selection.label, Modifier.weight(1f), RunovaType.label.copy(fontWeight = FontWeight.SemiBold), maxLines = 1)
        selection.actions.forEach { action ->
            when (action) {
                GitFileAction.STAGE -> RunovaChip("Stage", { intents.actOnSelection(action) }, icon = RunovaIcons.Add, tone = ChipTone.Primary)
                GitFileAction.UNSTAGE -> RunovaChip("Unstage", { intents.actOnSelection(action) }, icon = RunovaIcons.Minus, tone = ChipTone.Primary)
                GitFileAction.DISCARD -> RunovaChip("Discard", { intents.actOnSelection(action) }, icon = RunovaIcons.Eraser, tone = ChipTone.Danger)
            }
        }
    }
}

@Composable
private fun CommitSheet(state: GitStateView, intents: GitIntents, onClose: () -> Unit) {
    var message by remember { mutableStateOf("") }
    val asking = LocalGitTools.current.ai?.let { it.kind == GitAiKind.COMMIT && it.loading } == true
    TakeAiAnswer(GitAiKind.COMMIT, { message = it }, intents.aiTaken)
    BackHandler(onBack = onClose)
    val send = { push: Boolean ->
        intents.commit(message.trim(), push)
        onClose()
    }
    RunovaSheet(state.commitLabel, onClose) {
        RunovaText(
            "On ${state.branch ?: "a detached commit"}",
            style = RunovaType.small,
            color = RunovaTheme.colors.mutedForeground,
        )
        Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            RunovaTextArea(message, { message = it }, "What changed and why", Modifier.weight(1f), minHeight = 110.dp)
            AiButton(asking, "Suggest a commit message", intents.suggestCommit, intents.cancelAi)
        }
        AiNote(GitAiKind.COMMIT)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            RunovaButton(
                "Commit",
                onClick = { send(false) },
                Modifier.weight(1f),
                kind = ButtonKind.Soft,
                enabled = message.isNotBlank(),
                icon = RunovaIcons.Commit,
            )
            if (state.hasRemote) {
                RunovaButton(
                    "Commit and push",
                    onClick = { send(true) },
                    Modifier.weight(1.3f),
                    enabled = message.isNotBlank(),
                    icon = RunovaIcons.Push,
                )
            }
        }
    }
}

@Composable
private fun StashSheet(intents: GitIntents, onClose: () -> Unit) {
    var message by remember { mutableStateOf("") }
    var untracked by remember { mutableStateOf(false) }
    var keepStaged by remember { mutableStateOf(false) }
    BackHandler(onBack = onClose)
    RunovaSheet("Stash changes", onClose) {
        RunovaText(
            "Puts your changes aside so the working tree is clean. Bring them back from Branches.",
            style = RunovaType.small,
            color = RunovaTheme.colors.mutedForeground,
        )
        RunovaTextField(message, { message = it }, "A note for later (optional)", icon = RunovaIcons.Edit)
        ToggleRow("Include new files", untracked) { untracked = it }
        ToggleRow("Keep what is staged", keepStaged) { keepStaged = it }
        RunovaButton(
            "Stash",
            onClick = {
                intents.stashPush(message.trim().ifEmpty { null }, untracked, keepStaged)
                onClose()
            },
            Modifier.fillMaxWidth(),
            icon = RunovaIcons.Stash,
        )
    }
}

@Composable
private fun ToggleRow(label: String, on: Boolean, onChange: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
        RunovaText(label, Modifier.weight(1f), RunovaType.label)
        RunovaToggle(on, onChange, label)
    }
}

@Composable
private fun DiffScreen(diff: GitDiffView, intents: GitIntents) {
    RunovaScreen(diff.path, onBack = intents.closeDiff) {
        Row(Modifier.padding(start = 16.dp, top = 12.dp, bottom = 8.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            when (diff.group) {
                GitGroup.STAGED -> RunovaChip("Unstage", { intents.unstage(listOf(diff.path)) }, icon = RunovaIcons.Minus)
                GitGroup.UNSTAGED, GitGroup.UNTRACKED -> {
                    RunovaChip("Stage", { intents.stage(listOf(diff.path)) }, icon = RunovaIcons.Add)
                    RunovaChip("Discard", { intents.discard(diff.path, diff.group) }, icon = RunovaIcons.Eraser, tone = ChipTone.Danger)
                }
                GitGroup.CONFLICT -> {}
            }
        }
        when {
            diff.loading -> LoadingRows()
            diff.tooLarge -> RunovaEmptyState(
                RunovaIcons.Warning,
                "Too large to show on a phone",
                "Open it in Runova on the computer.",
            )
            diff.binary -> RunovaEmptyState(RunovaIcons.Warning, "Binary file", "There's no text to compare.")
            diff.lines.isEmpty() -> RunovaEmptyState(RunovaIcons.Check, "No differences", "")
            else -> LazyColumn(Modifier.fillMaxSize().background(RunovaTokens.Terminal.background)) {
                items(diff.lines) { DiffLine(it) }
            }
        }
    }
}

@Composable
private fun DiffLine(line: DiffLineView) {
    val theme = RunovaTokens.Terminal
    val (fill, ink) = when (line.kind) {
        DiffLineKind.ADDED -> theme.green.copy(alpha = 0.16f) to theme.foreground
        DiffLineKind.REMOVED -> theme.red.copy(alpha = 0.16f) to theme.foreground
        DiffLineKind.HUNK -> Color.Transparent to theme.brightBlack
        DiffLineKind.CONTEXT -> Color.Transparent to theme.foreground
    }
    BasicText(
        line.text,
        Modifier.fillMaxWidth().background(fill).padding(horizontal = 10.dp, vertical = 1.dp),
        style = RunovaType.mono.copy(color = ink),
    )
}

@Composable
private fun BranchesTab(git: GitScreen, intents: GitIntents) {
    var name by remember { mutableStateOf("") }
    val asking = LocalGitTools.current.ai?.let { it.kind == GitAiKind.BRANCH && it.loading } == true
    TakeAiAnswer(GitAiKind.BRANCH, { name = it }, intents.aiTaken)
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 24.dp)) {
        item(key = "new") {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                RunovaTextField(name, { name = it }, "New branch name", Modifier.weight(1f), icon = RunovaIcons.Git)
                AiButton(asking, "Suggest a branch name", intents.suggestBranch, intents.cancelAi)
                RunovaButton(
                    "Create",
                    onClick = {
                        intents.createBranch(name)
                        name = ""
                    },
                    enabled = name.isNotBlank(),
                    icon = RunovaIcons.Add,
                )
            }
        }
        item(key = "ai") { Box(Modifier.padding(vertical = 4.dp)) { AiNote(GitAiKind.BRANCH) } }
        items(git.branches, key = { "b/${it.name}" }) { BranchRow(it, intents) }
        item(key = "stash-title") {
            RunovaSectionTitle("Stashes", Modifier.padding(top = 16.dp, bottom = 4.dp))
        }
        if (git.stashes.isEmpty()) {
            item(key = "no-stash") {
                RunovaText("Nothing is stashed.", style = RunovaType.small, color = RunovaTheme.colors.mutedForeground)
            }
        }
        items(git.stashes, key = { "s/${it.reference}" }) { StashRow(it, intents) }
    }
}

@Composable
private fun BranchRow(branch: GitBranchView, intents: GitIntents) {
    RunovaListRow(
        title = branch.name,
        detail = if (branch.local) null else "On the remote",
        icon = RunovaIcons.Git,
        onClick = if (branch.current) null else ({ intents.checkout(branch.name) }),
        trailing = {
            when {
                branch.current -> RunovaBadge("Current", BadgeTone.Primary, dot = true)
                branch.local -> RunovaChip("Delete", { intents.deleteBranch(branch.name) }, icon = RunovaIcons.Trash, tone = ChipTone.Danger)
                else -> Box {}
            }
        },
    )
}

@Composable
private fun StashRow(stash: GitStashView, intents: GitIntents) {
    // The actions get their own line, so a stash's message is not cut short to make room for them.
    Column(Modifier.padding(vertical = 4.dp).fillMaxWidth().runovaGlass(RoundedCornerShape(14.dp))) {
        RunovaListRow(title = stash.message, detail = stash.reference, icon = RunovaIcons.Stash, flat = true)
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
