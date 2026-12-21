package com.runovahq.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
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
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaScreen
import com.runovahq.app.design.RunovaSectionTitle
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import com.runovahq.app.design.runovaGlass
import uniffi.runova_ffi.GitActivityView
import uniffi.runova_ffi.GitCommitFileView
import uniffi.runova_ffi.GitCommitRowView
import uniffi.runova_ffi.GitCommitView
import uniffi.runova_ffi.GitHistoryView
import uniffi.runova_ffi.GitStateView

/** A branch's history: its last 12 weeks as a strip, then its commits on a line, newest first. */
@Composable
fun HistoryTab(history: GitHistoryView?, state: GitStateView, intents: GitIntents) {
    val colors = RunovaTheme.colors
    when {
        history == null || (history.loading && history.commits.isEmpty()) -> LoadingRows()
        history.problem != null && history.commits.isEmpty() -> RunovaEmptyState(
            RunovaIcons.History,
            "The history can't be read",
            history.problem!!,
            tone = BadgeTone.Warning,
        )
        else -> LazyColumn(
            Modifier.fillMaxSize().testTag("git-history"),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 24.dp),
        ) {
            if (!history.current) {
                item(key = "branch") {
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .padding(bottom = 10.dp)
                            .runovaGlass(RoundedCornerShape(16.dp))
                            .padding(start = 14.dp, end = 8.dp, top = 8.dp, bottom = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        RunovaIcon(RunovaIcons.Git, size = 15.dp, color = colors.primary)
                        RunovaText(
                            "History of ${history.branch}",
                            Modifier.weight(1f).padding(start = 10.dp),
                            style = RunovaType.label.copy(fontWeight = FontWeight.SemiBold),
                            maxLines = 1,
                        )
                        state.branch?.let { RunovaChip("Show $it", { intents.showHistory(null) }) }
                    }
                }
            }
            history.activity?.let { activity -> item(key = "activity") { ActivityCard(activity) } }
            item(key = "title") {
                RunovaSectionTitle("Commits", Modifier.padding(top = 14.dp, bottom = 6.dp))
            }
            itemsIndexed(history.commits, key = { _, c -> c.hash }) { index, commit ->
                CommitRow(commit, first = index == 0, last = index == history.commits.lastIndex && !history.more) {
                    intents.openCommit(commit.hash)
                }
            }
            item(key = "end") {
                Box(Modifier.fillMaxWidth().padding(top = 14.dp), contentAlignment = Alignment.Center) {
                    when {
                        history.more -> RunovaButton(
                            if (history.loadingMore) "Reading older commits…" else "Show older commits",
                            intents.historyMore,
                            kind = ButtonKind.Soft,
                            enabled = !history.loadingMore,
                            icon = RunovaIcons.History,
                        )
                        history.commits.isNotEmpty() -> RunovaText(
                            "That's the first commit.",
                            style = RunovaType.small,
                            color = colors.mutedForeground,
                        )
                    }
                }
            }
        }
    }
}

/** Twelve weeks of commits, a column a week and a square a day, brighter the busier. */
@Composable
private fun ActivityCard(activity: GitActivityView) {
    val colors = RunovaTheme.colors
    Column(
        Modifier.fillMaxWidth().runovaGlass(RoundedCornerShape(18.dp)).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            RunovaText(
                activity.label,
                Modifier.weight(1f),
                style = RunovaType.label.copy(fontWeight = FontWeight.SemiBold),
            )
            RunovaText("12 weeks", style = RunovaType.small, color = colors.mutedForeground)
        }
        val empty = colors.foreground.copy(alpha = 0.06f)
        val levels = activity.levels.map { it.toInt() }
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val weeks = (levels.size + 6) / 7
            Box(
                Modifier
                    .fillMaxWidth()
                    .height(84.dp)
                    .semantics { contentDescription = activity.label }
                    .drawBehind {
                        val gap = 3.dp.toPx()
                        val cellWidth = (size.width - gap * (weeks - 1)) / weeks
                        val cellHeight = (size.height - gap * 6) / 7
                        val corner = CornerRadius(2.5.dp.toPx())
                        levels.forEachIndexed { day, level ->
                            val color = if (level == 0) empty else colors.primary.copy(alpha = 0.2f + 0.2f * level)
                            drawRoundRect(
                                color,
                                Offset((day / 7) * (cellWidth + gap), (day % 7) * (cellHeight + gap)),
                                Size(cellWidth, cellHeight),
                                corner,
                            )
                        }
                    },
            )
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            RunovaText("Less", style = RunovaType.caption, color = colors.mutedForeground)
            for (level in 0..4) {
                Box(
                    Modifier
                        .size(9.dp)
                        .clip(RoundedCornerShape(2.dp))
                        .background(if (level == 0) empty else colors.primary.copy(alpha = 0.2f + 0.2f * level)),
                )
            }
            RunovaText("More", style = RunovaType.caption, color = colors.mutedForeground)
        }
    }
}

/** A commit on the branch's line: a dot for each commit, a ring for a merge. */
@Composable
private fun CommitRow(commit: GitCommitRowView, first: Boolean, last: Boolean, onClick: () -> Unit) {
    val colors = RunovaTheme.colors
    val line = colors.primary.copy(alpha = 0.35f)
    Row(
        Modifier
            .fillMaxWidth()
            .height(IntrinsicSize.Min)
            .clip(RoundedCornerShape(14.dp))
            .clickable(onClick = onClick)
            .padding(end = 4.dp),
    ) {
        // The branch's line runs the whole height of the row, so rows of two lines stay joined.
        Box(
            Modifier
                .width(28.dp)
                .fillMaxHeight()
                .drawBehind {
                    val x = size.width / 2
                    val dotY = 22.dp.toPx()
                    val stroke = 2.dp.toPx()
                    if (!first) drawLine(line, Offset(x, 0f), Offset(x, dotY), stroke)
                    if (!last) drawLine(line, Offset(x, dotY), Offset(x, size.height), stroke)
                },
        ) {
            Box(
                Modifier
                    .padding(top = 16.dp)
                    .align(Alignment.TopCenter)
                    .size(12.dp)
                    .clip(CircleShape)
                    .background(if (commit.merge) colors.background else colors.primary)
                    .border(2.dp, colors.primary, CircleShape),
            )
        }
        Column(Modifier.weight(1f).padding(start = 6.dp, top = 10.dp, bottom = 10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            RunovaText(
                commit.subject,
                style = RunovaType.label.copy(fontWeight = FontWeight.Medium),
                maxLines = 2,
            )
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                RunovaText(
                    "${commit.author} · ${commit.`when`}",
                    Modifier.weight(1f, fill = false),
                    style = RunovaType.small,
                    color = colors.mutedForeground,
                    maxLines = 1,
                )
                if (commit.merge) RunovaBadge("Merge", BadgeTone.Neutral)
                for (tag in commit.tags) RunovaBadge(tag, BadgeTone.Primary)
            }
        }
        BasicText(
            commit.shortHash,
            Modifier.padding(top = 12.dp, start = 8.dp),
            style = RunovaType.mono.copy(color = colors.mutedForeground),
        )
    }
}

/** A commit or a stash in full: its message, who made it and when, and the files it touched. */
@Composable
fun CommitScreen(commit: GitCommitView, intents: GitIntents) {
    val colors = RunovaTheme.colors
    val clipboard = LocalClipboardManager.current
    BackHandler(onBack = intents.closeCommit)
    RunovaScreen(
        commit.title,
        subtitle = commit.stash ?: commit.`when`.ifEmpty { null },
        onBack = intents.closeCommit,
        trailing = {
            RunovaIconButton(RunovaIcons.Copy, "Copy the commit id", { clipboard.setText(AnnotatedString(commit.hash)) })
        },
    ) {
        if (commit.loading && commit.subject.isEmpty()) {
            LoadingRows()
            return@RunovaScreen
        }
        LazyColumn(
            Modifier.fillMaxSize(),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            item(key = "message") {
                Column(
                    Modifier.fillMaxWidth().runovaGlass(RoundedCornerShape(18.dp)).padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    RunovaText(commit.subject, style = RunovaType.title)
                    if (commit.body.isNotEmpty()) {
                        RunovaText(commit.body, style = RunovaType.body, color = colors.foreground.copy(alpha = 0.78f))
                    }
                    if (commit.tags.isNotEmpty()) {
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            for (tag in commit.tags) RunovaBadge(tag, BadgeTone.Primary)
                        }
                    }
                }
            }
            item(key = "who") { WhoCard(commit) }
            commit.stash?.let { reference ->
                item(key = "stash") {
                    Row(
                        Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        RunovaChip("Apply", { intents.stashApply(reference) }, icon = RunovaIcons.Check, tone = ChipTone.Primary)
                        RunovaChip("Pop", { intents.stashPop(reference) }, icon = RunovaIcons.Pull)
                        Spacer(Modifier.weight(1f))
                        RunovaIconButton(RunovaIcons.Trash, "Drop $reference", { intents.stashDrop(reference) }, tint = colors.destructive)
                    }
                }
            }
            item(key = "files-title") {
                Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    RunovaText(
                        commit.filesLabel,
                        Modifier.weight(1f),
                        style = RunovaType.label.copy(fontWeight = FontWeight.SemiBold),
                    )
                    RunovaDiffStat(commit.additions.toInt(), commit.deletions.toInt())
                }
            }
            items(commit.files, key = { it.path }) { file ->
                CommitFileRow(file) { intents.openCommitFile(file.path) }
            }
            if (commit.loading) item(key = "more-files") { LoadingRows() }
            if (commit.truncated) {
                item(key = "truncated") {
                    RunovaText(
                        "Only the first files are sent to a phone. Open the commit in Runova on the computer for the rest.",
                        style = RunovaType.small,
                        color = colors.mutedForeground,
                    )
                }
            }
        }
    }
}

@Composable
private fun WhoCard(commit: GitCommitView) {
    val colors = RunovaTheme.colors
    Column(
        Modifier.fillMaxWidth().runovaGlass(RoundedCornerShape(18.dp)).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(
                Modifier.size(36.dp).clip(CircleShape).background(colors.primary.copy(alpha = 0.16f)),
                contentAlignment = Alignment.Center,
            ) {
                RunovaText(
                    commit.author.take(1).uppercase(),
                    style = RunovaType.label.copy(fontWeight = FontWeight.Bold),
                    color = colors.primary,
                )
            }
            Column(Modifier.weight(1f)) {
                RunovaText(commit.author, style = RunovaType.label.copy(fontWeight = FontWeight.SemiBold), maxLines = 1)
                if (commit.email.isNotEmpty()) {
                    RunovaText(commit.email, style = RunovaType.small, color = colors.mutedForeground, maxLines = 1)
                }
            }
        }
        Fact("Date", commit.date)
        Fact("Commit", commit.shortHash, mono = true)
        for (parent in commit.parents) Fact(if (commit.parents.size > 1) "Parents" else "Parent", parent, mono = true)
    }
}

@Composable
private fun Fact(label: String, value: String, mono: Boolean = false) {
    val colors = RunovaTheme.colors
    Row(verticalAlignment = Alignment.CenterVertically) {
        RunovaText(label, Modifier.width(72.dp), style = RunovaType.small, color = colors.mutedForeground)
        if (mono) {
            BasicText(value, style = RunovaType.mono.copy(color = colors.foreground))
        } else {
            RunovaText(value, style = RunovaType.small)
        }
    }
}

/** What a status letter is called and its colour, as the changes list shows it. */
@Composable
private fun statusOf(letter: String): Pair<String, Color> {
    val colors = RunovaTheme.colors
    return when (letter) {
        "A" -> "Added" to colors.success
        "D" -> "Deleted" to colors.destructive
        "R" -> "Renamed" to colors.primary
        "C" -> "Copied" to colors.primary
        "T" -> "Type changed" to colors.warning
        else -> "Modified" to colors.warning
    }
}

@Composable
private fun CommitFileRow(file: GitCommitFileView, onClick: () -> Unit) {
    val colors = RunovaTheme.colors
    val (label, tone) = statusOf(file.status)
    Row(
        Modifier
            .fillMaxWidth()
            .runovaGlass(RoundedCornerShape(14.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(
            Modifier
                .size(24.dp)
                .clip(RoundedCornerShape(7.dp))
                .background(tone.copy(alpha = 0.16f))
                .semantics { contentDescription = label },
            contentAlignment = Alignment.Center,
        ) {
            RunovaText(file.status, style = RunovaType.caption.copy(fontWeight = FontWeight.Bold), color = tone)
        }
        Column(Modifier.weight(1f)) {
            RunovaText(file.name, style = RunovaType.label.copy(fontWeight = FontWeight.Medium), maxLines = 1)
            val where = file.origPath?.let { "From ${it.substringAfterLast('/')}" } ?: file.folder
            where?.let {
                RunovaText(it, style = RunovaType.small, color = colors.mutedForeground, maxLines = 1)
            }
        }
        when {
            file.binary -> RunovaBadge("Binary", BadgeTone.Neutral)
            file.additions + file.deletions > 0u -> RunovaDiffStat(file.additions.toInt(), file.deletions.toInt(), blocks = false)
        }
        RunovaIcon(RunovaIcons.Right, size = 12.dp, color = colors.mutedForeground)
    }
}
