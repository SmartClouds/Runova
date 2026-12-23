package com.runovahq.app.ui

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.BadgeTone
import com.runovahq.app.design.ButtonKind
import com.runovahq.app.design.ChipTone
import com.runovahq.app.design.RunovaAvatar
import com.runovahq.app.design.RunovaBadge
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaChip
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIconButton
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaSectionTitle
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTextArea
import com.runovahq.app.design.RunovaTextField
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaToggle
import com.runovahq.app.design.RunovaType
import com.runovahq.app.design.runovaGlass
import uniffi.runova_ffi.GitPrCheckState
import uniffi.runova_ffi.GitPrCheckView
import uniffi.runova_ffi.GitPrInfoView
import uniffi.runova_ffi.GitPrMergeResultView
import uniffi.runova_ffi.GitPrThreadView
import uniffi.runova_ffi.GitPrView

private val CARD = RoundedCornerShape(14.dp)

/** A branch's pull request, or the form to open one, as the Git section's last tab. */
@Composable
fun PrTab(pr: GitPrView, intents: GitIntents) {
    val colors = RunovaTheme.colors
    val links = LocalUriHandler.current
    var title by rememberSaveable { mutableStateOf("") }
    var body by rememberSaveable { mutableStateOf("") }
    var draft by rememberSaveable { mutableStateOf(false) }
    var comment by rememberSaveable { mutableStateOf("") }
    LaunchedEffect(pr.suggestion) {
        pr.suggestion?.let {
            title = it.title
            body = it.body
            intents.prSuggestionTaken()
        }
    }
    LaunchedEffect(pr.review) {
        pr.review?.let {
            comment = it
            intents.prReviewTaken()
        }
    }
    Column(Modifier.fillMaxSize()) {
        if (pr.loading) {
            Box(Modifier.weight(1f)) { LoadingRows() }
            return@Column
        }
        Column(
            Modifier.weight(1f).fillMaxWidth().testTag("git-pr").verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            pr.note?.let { RunovaText(it, style = RunovaType.small, color = colors.warning) }
            pr.error?.let { RunovaText(it, style = RunovaType.small, color = colors.destructive) }
            pr.mergeResult?.let { MergeResultCard(it, pr.merging, intents) }
            pr.pr?.let { info ->
                SummaryCard(info, pr.openLabel) { links.openUri(info.url) }
                if (info.canCleanUp) CleanUpCard(info, pr.merging, intents)
                if (info.checks.isNotEmpty()) Checks(info) { url -> links.openUri(url) }
                Threads(info, intents)
                if (info.isOpen) MergeCard(info, pr.merging, intents)
                SectionHead("Comment", null)
                RunovaButton(
                    if (pr.reviewing) "Stop" else "Review with AI",
                    onClick = if (pr.reviewing) intents.cancelPrAi else intents.reviewPr,
                    Modifier.fillMaxWidth(),
                    kind = if (pr.reviewing) ButtonKind.Danger else ButtonKind.Tint,
                    icon = if (pr.reviewing) RunovaIcons.Stop else RunovaIcons.Sparkles,
                )
                if (pr.reviewing) {
                    RunovaText("The AI on this computer is reading the changes.", style = RunovaType.small, color = colors.primary)
                }
                pr.reviewNote?.takeIf { comment.isNotEmpty() }?.let {
                    RunovaText(it, style = RunovaType.small, color = colors.mutedForeground)
                }
                RunovaTextArea(comment, { comment = it }, "Say something to everyone on it", minHeight = 110.dp)
                RunovaButton(
                    "Post as a comment",
                    onClick = { intents.postReview(comment) },
                    Modifier.fillMaxWidth(),
                    kind = ButtonKind.Soft,
                    enabled = comment.isNotBlank(),
                    icon = RunovaIcons.Comment,
                )
            }
            if (pr.canCreate) {
                RunovaText("${pr.branchLabel} into ${pr.base}, ${pr.aheadLabel}", style = RunovaType.small, color = colors.mutedForeground)
                if (pr.dirty) {
                    RunovaText("You have uncommitted changes that won't be included.", style = RunovaType.small, color = colors.warning)
                }
                RunovaButton(
                    if (pr.suggesting) "Stop" else "Write it with AI",
                    onClick = if (pr.suggesting) intents.cancelPrAi else intents.suggestPr,
                    Modifier.fillMaxWidth(),
                    kind = if (pr.suggesting) ButtonKind.Danger else ButtonKind.Tint,
                    icon = if (pr.suggesting) RunovaIcons.Stop else RunovaIcons.Sparkles,
                )
                RunovaTextField(title, { title = it }, "Title", icon = RunovaIcons.Edit)
                RunovaTextArea(body, { body = it }, "What changed and why", minHeight = 120.dp)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    RunovaText("Open as a draft", Modifier.weight(1f), RunovaType.label)
                    RunovaToggle(draft, { draft = it }, "Open as a draft")
                }
                RunovaButton(
                    pr.createLabel,
                    onClick = { intents.createPr(title.trim(), body, draft) },
                    Modifier.fillMaxWidth(),
                    enabled = title.isNotBlank() && !pr.suggesting,
                    icon = RunovaIcons.Git,
                )
            }
            pr.fallbackUrl?.let { url ->
                RunovaChip(pr.finishLabel, { links.openUri(url) }, icon = RunovaIcons.External, tone = ChipTone.Primary)
            }
        }
    }
}

@Composable
private fun SectionHead(title: String, detail: String?) {
    Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        RunovaSectionTitle(title, Modifier.weight(1f))
        detail?.takeIf { it.isNotEmpty() }?.let {
            RunovaText(it, style = RunovaType.small, color = RunovaTheme.colors.mutedForeground)
        }
    }
}

private fun stateTone(label: String) = when (label) {
    "Merged" -> BadgeTone.Success
    "Closed" -> BadgeTone.Danger
    "Draft" -> BadgeTone.Neutral
    else -> BadgeTone.Primary
}

private fun reviewTone(label: String) = when (label) {
    "Approved" -> BadgeTone.Success
    "Changes requested" -> BadgeTone.Danger
    else -> BadgeTone.Warning
}

@Composable
private fun SummaryCard(info: GitPrInfoView, openLabel: String, onOpen: () -> Unit) {
    val colors = RunovaTheme.colors
    Column(Modifier.fillMaxWidth().runovaGlass().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            RunovaBadge(info.stateLabel, stateTone(info.stateLabel), dot = true)
            info.reviewLabel?.let { RunovaBadge(it, reviewTone(it)) }
            Spacer(Modifier.weight(1f))
            RunovaText(info.numberLabel, style = RunovaType.small, color = colors.mutedForeground)
        }
        RunovaText(info.title, style = RunovaType.title)
        if (info.head.isNotEmpty()) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                RunovaIcon(RunovaIcons.Git, size = 13.dp, color = colors.primary)
                RunovaText(info.head, style = RunovaType.small, color = colors.foreground, maxLines = 1)
                RunovaIcon(RunovaIcons.Right, size = 11.dp, color = colors.mutedForeground)
                RunovaText(info.base, style = RunovaType.small, color = colors.foreground, maxLines = 1)
            }
        }
        RunovaText(
            info.meta,
            style = RunovaType.small,
            color = if (info.checksFailed) colors.destructive else colors.mutedForeground,
        )
        info.unresolvedLabel?.let { RunovaText(it, style = RunovaType.small, color = colors.warning) }
        RunovaChip(openLabel, onOpen, icon = RunovaIcons.External)
    }
}

private fun checkLook(state: GitPrCheckState) = when (state) {
    GitPrCheckState.FAILED -> Triple(RunovaIcons.Error, "failed", 0)
    GitPrCheckState.RUNNING -> Triple(RunovaIcons.Clock, "still running", 1)
    GitPrCheckState.PASSED -> Triple(RunovaIcons.Success, "passed", 2)
    GitPrCheckState.OTHER -> Triple(RunovaIcons.Minus, "finished", 3)
}

@Composable
private fun Checks(info: GitPrInfoView, onOpen: (String) -> Unit) {
    SectionHead("Checks", info.checksLabel)
    Column(Modifier.fillMaxWidth().runovaGlass(CARD)) {
        info.checks.forEach { CheckRow(it, onOpen) }
    }
}

@Composable
private fun CheckRow(check: GitPrCheckView, onOpen: (String) -> Unit) {
    val colors = RunovaTheme.colors
    val (glyph, word, kind) = checkLook(check.state)
    val tint = when (kind) {
        0 -> colors.destructive
        1 -> colors.warning
        2 -> colors.primary
        else -> colors.mutedForeground
    }
    val url = check.url
    Row(
        Modifier.fillMaxWidth()
            .then(if (url != null) Modifier.clickable(role = Role.Button) { onOpen(url) } else Modifier)
            .padding(horizontal = 16.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        RunovaIcon(glyph, size = 15.dp, color = tint, label = "${check.name} $word")
        RunovaText(check.name, Modifier.weight(1f), RunovaType.label, maxLines = 1)
        if (url != null) RunovaIcon(RunovaIcons.External, size = 12.dp, color = colors.mutedForeground)
    }
}

@Composable
private fun Threads(info: GitPrInfoView, intents: GitIntents) {
    if (info.openThreads.isEmpty() && info.resolvedThreads.isEmpty()) return
    var showResolved by remember { mutableStateOf(false) }
    SectionHead("Review threads", info.threadsLabel)
    info.openThreads.forEach { ThreadCard(it, intents) }
    if (info.resolvedThreads.isNotEmpty()) {
        RunovaChip(
            if (showResolved) "Hide resolved" else "Show ${info.resolvedThreads.size} resolved",
            { showResolved = !showResolved },
            icon = RunovaIcons.DoneAll,
        )
        if (showResolved) info.resolvedThreads.forEach { ThreadCard(it, intents) }
    }
}

@Composable
private fun ThreadCard(thread: GitPrThreadView, intents: GitIntents) {
    val colors = RunovaTheme.colors
    var reply by rememberSaveable(thread.id) { mutableStateOf("") }
    Column(
        Modifier.fillMaxWidth().runovaGlass(CARD).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            RunovaIcon(RunovaIcons.FileCode, size = 13.dp, color = if (thread.resolved) colors.mutedForeground else colors.primary)
            RunovaText(
                thread.place,
                Modifier.weight(1f),
                RunovaType.small.copy(fontWeight = FontWeight.Medium),
                if (thread.resolved) colors.mutedForeground else colors.foreground,
                maxLines = 1,
            )
            if (thread.outdated) RunovaBadge("Outdated", BadgeTone.Warning)
            if (thread.resolved) RunovaBadge("Resolved", BadgeTone.Success)
        }
        thread.comments.forEach { comment ->
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                RunovaAvatar(comment.author.take(2).uppercase(), comment.author.sumOf { it.code }, size = 26.dp)
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        RunovaText(comment.author, style = RunovaType.label)
                        RunovaText(comment.ago, style = RunovaType.caption, color = colors.mutedForeground)
                    }
                    RunovaText(comment.body, style = RunovaType.small, color = colors.foreground)
                }
            }
        }
        if (thread.resolved) {
            RunovaChip("Open again", { intents.prResolveThread(thread.id, false) }, icon = RunovaIcons.Undo)
        } else {
            val first = thread.comments.firstOrNull()?.author
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                RunovaTextField(
                    reply,
                    { reply = it },
                    if (first != null) "Reply to $first" else "Reply",
                    Modifier.weight(1f),
                )
                RunovaIconButton(
                    RunovaIcons.Send,
                    "Send the reply",
                    {
                        intents.prReply(thread.id, reply.trim())
                        reply = ""
                    },
                    tint = colors.primary,
                    enabled = reply.isNotBlank(),
                )
            }
            RunovaChip("Resolve", { intents.prResolveThread(thread.id, true) }, icon = RunovaIcons.Check, tone = ChipTone.Primary)
        }
    }
}

@Composable
private fun NoteLine(text: String, glyph: String, tint: androidx.compose.ui.graphics.Color) {
    Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        RunovaIcon(glyph, Modifier.padding(top = 2.dp), size = 13.dp, color = tint)
        RunovaText(text, style = RunovaType.small, color = tint)
    }
}

@Composable
private fun MergeCard(info: GitPrInfoView, merging: Boolean, intents: GitIntents) {
    val colors = RunovaTheme.colors
    var method by remember(info.methods) { mutableStateOf(info.methods.firstOrNull()?.key.orEmpty()) }
    var cleanup by remember { mutableStateOf(true) }
    val held = cleanup && info.cleanupNote != null
    SectionHead("Merge", null)
    Column(Modifier.fillMaxWidth().runovaGlass(CARD).padding(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (info.blockers.isNotEmpty() || info.warnings.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                info.blockers.forEach { NoteLine(it, RunovaIcons.Ban, colors.destructive) }
                info.warnings.forEach { NoteLine(it, RunovaIcons.Warning, colors.warning) }
            }
        }
        if (info.canMarkReady) {
            RunovaButton(
                "Mark ready for review",
                onClick = intents.prMarkReady,
                Modifier.fillMaxWidth(),
                kind = ButtonKind.Tint,
                enabled = !merging,
                icon = RunovaIcons.DoneAll,
            )
        }
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            info.methods.forEach { option ->
                val chosen = option.key == method
                Row(
                    Modifier.fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .border(1.dp, if (chosen) colors.primary else colors.border, RoundedCornerShape(12.dp))
                        .clickable(role = Role.RadioButton) { method = option.key }
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    if (chosen) {
                        RunovaIcon(RunovaIcons.Success, size = 16.dp, color = colors.primary)
                    } else {
                        Box(Modifier.size(16.dp).border(1.5.dp, colors.mutedForeground, CircleShape))
                    }
                    Column(Modifier.weight(1f)) {
                        RunovaText(option.label, style = RunovaType.label)
                        RunovaText(option.detail, style = RunovaType.caption, color = colors.mutedForeground)
                    }
                }
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                RunovaText("Clean up after", style = RunovaType.label)
                RunovaText(
                    "Switch to ${info.base}, pull it, delete the branch",
                    style = RunovaType.caption,
                    color = colors.mutedForeground,
                )
            }
            Spacer(Modifier.width(8.dp))
            RunovaToggle(cleanup, { cleanup = it }, "Clean up after the merge")
        }
        info.cleanupNote?.takeIf { cleanup }?.let { NoteLine(it, RunovaIcons.Warning, colors.warning) }
        RunovaButton(
            "Merge ${info.numberLabel}",
            onClick = { intents.prMerge(method, cleanup) },
            Modifier.fillMaxWidth(),
            enabled = info.canMerge && !merging && !held && method.isNotEmpty(),
            icon = RunovaIcons.Git,
        )
        if (merging) RunovaText("Merging…", style = RunovaType.small, color = colors.primary)
    }
}

@Composable
private fun CleanUpCard(info: GitPrInfoView, merging: Boolean, intents: GitIntents) {
    val colors = RunovaTheme.colors
    Column(Modifier.fillMaxWidth().runovaGlass(CARD).padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        RunovaText("Still on ${info.head}", style = RunovaType.label)
        RunovaText(
            "It's merged. Switch to ${info.base}, pull it and delete ${info.head} here.",
            style = RunovaType.small,
            color = colors.mutedForeground,
        )
        info.cleanupNote?.let { NoteLine(it, RunovaIcons.Warning, colors.warning) }
        RunovaButton(
            "Clean up",
            onClick = intents.prCleanUp,
            Modifier.fillMaxWidth(),
            kind = ButtonKind.Tint,
            enabled = !merging && info.cleanupNote == null,
            icon = RunovaIcons.Eraser,
        )
    }
}

@Composable
private fun MergeResultCard(result: GitPrMergeResultView, merging: Boolean, intents: GitIntents) {
    val colors = RunovaTheme.colors
    val tint = when {
        !result.merged -> colors.destructive
        !result.ok -> colors.warning
        else -> colors.primary
    }
    Column(Modifier.fillMaxWidth().runovaGlass(CARD).padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            RunovaIcon(if (result.ok) RunovaIcons.Success else RunovaIcons.Warning, size = 18.dp, color = tint)
            RunovaText(result.title, Modifier.weight(1f), RunovaType.label)
            RunovaIconButton(RunovaIcons.Close, "Put the result away", intents.prMergeResultSeen)
        }
        result.steps.forEach { step ->
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                RunovaIcon(
                    if (step.ok) RunovaIcons.Check else RunovaIcons.Close,
                    Modifier.padding(top = 2.dp).size(14.dp),
                    size = 14.dp,
                    color = if (step.ok) colors.primary else colors.destructive,
                )
                Column(Modifier.weight(1f)) {
                    RunovaText(step.label, style = RunovaType.small.copy(fontWeight = FontWeight.Medium))
                    RunovaText(step.message, style = RunovaType.caption, color = colors.mutedForeground)
                }
            }
        }
        if (result.canRetryCleanup) {
            RunovaButton(
                "Clean up again",
                onClick = intents.prCleanUp,
                Modifier.fillMaxWidth(),
                kind = ButtonKind.Tint,
                enabled = !merging,
                icon = RunovaIcons.Repeat,
            )
        }
    }
}
