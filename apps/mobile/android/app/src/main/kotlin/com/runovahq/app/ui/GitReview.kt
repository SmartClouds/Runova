package com.runovahq.app.ui

import android.graphics.BitmapFactory
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.ButtonKind
import com.runovahq.app.design.ChipTone
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaChip
import com.runovahq.app.design.RunovaDiffStat
import com.runovahq.app.design.RunovaEmptyState
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIconButton
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaScreen
import com.runovahq.app.design.RunovaSnackbar
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaTokens
import com.runovahq.app.design.RunovaType
import com.runovahq.app.design.runovaGlass
import kotlinx.coroutines.launch
import uniffi.runova_ffi.DiffHunkView
import uniffi.runova_ffi.DiffLineKind
import uniffi.runova_ffi.DiffLineView
import uniffi.runova_ffi.GitDiffView
import uniffi.runova_ffi.GitFileAction
import uniffi.runova_ffi.GitGroup
import uniffi.runova_ffi.GitImageSideView
import uniffi.runova_ffi.GitScreen

/**
 * One file's diff, full screen: numbered lines in hunks, each hunk with its own actions, lines
 * picked by tapping them, and the next or previous file of the same group a tap away.
 */
@Composable
fun DiffScreen(git: GitScreen, diff: GitDiffView, intents: GitIntents) {
    RunovaScreen(
        diff.name.ifEmpty { diff.path },
        subtitle = listOfNotNull(
            diff.origPath?.let { "Renamed from $it" } ?: diff.folder,
            diff.commit?.let { "commit ${it.take(7)}" },
        ).joinToString(" · ").ifEmpty { null },
        onBack = intents.closeDiff,
        trailing = {
            if (diff.additions + diff.deletions > 0u) {
                RunovaDiffStat(diff.additions.toInt(), diff.deletions.toInt(), Modifier.padding(end = 8.dp))
            }
        },
    ) {
        // After the bar, so this one answers first: the key puts a selection away before it leaves.
        BackHandler {
            if (diff.selectionLabel != null) intents.diffClearSelection() else intents.closeDiff()
        }
        Box(Modifier.fillMaxSize()) {
            Column(Modifier.fillMaxSize()) {
                DiffToolbar(diff, intents)
                diff.note?.let { DiffNote(it, warning = diff.group == GitGroup.CONFLICT) }
                Box(Modifier.weight(1f)) { DiffBody(diff, intents) }
                DiffBottomBar(diff, intents)
            }
            git.undo?.let { undo ->
                RunovaSnackbar(
                    undo.label,
                    Modifier.align(Alignment.BottomCenter).padding(start = 12.dp, end = 12.dp, bottom = 76.dp),
                    action = "Undo",
                    onAction = intents.undoDiscard,
                    onDismiss = intents.dismissUndo,
                )
            }
        }
    }
}

@Composable
private fun DiffToolbar(diff: GitDiffView, intents: GitIntents) {
    val colors = RunovaTheme.colors
    val text = diff.image == null && !diff.binary && !diff.tooLarge
    Row(
        Modifier.fillMaxWidth().padding(start = 8.dp, end = 12.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        RunovaIconButton(RunovaIcons.Left, "Previous file", { intents.diffStep(false) }, enabled = diff.hasPrevious)
        RunovaText(diff.position, style = RunovaType.small, color = colors.mutedForeground)
        RunovaIconButton(RunovaIcons.Right, "Next file", { intents.diffStep(true) }, enabled = diff.hasNext)
        Spacer(Modifier.weight(1f))
        if (text) {
            ToggleChip("Wrap", diff.wrap, intents.diffToggleWrap)
            // History is read as it was, so there is no whitespace to hide and nothing to pick.
            if (diff.group != GitGroup.CONFLICT && diff.commit == null) {
                ToggleChip("Hide whitespace", diff.hideWhitespace, intents.diffToggleWhitespace)
            }
        }
    }
}

@Composable
private fun ToggleChip(text: String, on: Boolean, onClick: () -> Unit) {
    RunovaChip(
        text,
        onClick,
        Modifier.semantics { selected = on },
        icon = if (on) RunovaIcons.Check else null,
        tone = if (on) ChipTone.Primary else ChipTone.Soft,
    )
}

@Composable
private fun DiffNote(text: String, warning: Boolean) {
    val colors = RunovaTheme.colors
    val ink = if (warning) colors.warning else colors.mutedForeground
    Row(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 4.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(ink.copy(alpha = 0.1f))
            .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        RunovaIcon(if (warning) RunovaIcons.Warning else RunovaIcons.Info, size = 14.dp, color = ink)
        RunovaText(text, style = RunovaType.small, color = ink)
    }
}

@Composable
private fun DiffBody(diff: GitDiffView, intents: GitIntents) {
    val image = diff.image
    when {
        diff.loading -> LoadingRows()
        image != null && image.tooLarge -> RunovaEmptyState(
            RunovaIcons.Image,
            "Too large to show on a phone",
            "Open it in Runova on the computer.",
        )
        image != null -> ImageDiff(diff.name, image.before, image.after)
        diff.tooLarge -> RunovaEmptyState(
            RunovaIcons.Warning,
            "Too large to show on a phone",
            "Open it in Runova on the computer.",
        )
        diff.binary -> RunovaEmptyState(RunovaIcons.Warning, "Binary file", "There's no text to compare.")
        diff.lines.isEmpty() -> Column(
            Modifier.fillMaxWidth(),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            RunovaEmptyState(RunovaIcons.Check, "Nothing left to review here", "This file has no changes in this group now.")
            if (diff.hasNext) {
                RunovaButton("Next file", { intents.diffStep(true) }, kind = ButtonKind.Soft, icon = RunovaIcons.Right)
            }
        }
        else -> DiffLines(diff, intents)
    }
}

/** "lines 12 to 15", from a hunk's title, for what its buttons say to a screen reader. */
private fun DiffHunkView.spoken(): String = title.replaceFirstChar { it.lowercase() }

@Composable
private fun DiffLines(diff: GitDiffView, intents: GitIntents) {
    val theme = RunovaTokens.Terminal
    val list = rememberLazyListState()
    val sideways = rememberScrollState()
    val scope = rememberCoroutineScope()
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    val longest = remember(diff.lines) { diff.lines.filter { it.kind != DiffLineKind.HUNK }.maxByOrNull { it.text.length }?.text ?: "" }
    // Every line is drawn this wide when lines don't wrap, so they all scroll sideways together.
    val codeWidth = remember(longest) {
        with(density) { measurer.measure(longest, RunovaType.mono).size.width.toDp() + 16.dp }
    }
    val digits = remember(diff.lines) {
        diff.lines.maxOfOrNull { maxOf(it.oldLine ?: 0u, it.newLine ?: 0u) }?.toString()?.length ?: 1
    }
    val numberWidth = (digits * 8 + 6).dp
    val hunks = diff.hunks.associateBy { it.line.toInt() }
    val picking = diff.selectionLabel != null

    Box(Modifier.fillMaxSize().background(theme.background)) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val wide = if (diff.wrap) maxWidth else maxOf(maxWidth - numberWidth * 2 - 22.dp, codeWidth)
            LazyColumn(Modifier.fillMaxSize(), state = list, contentPadding = PaddingValues(bottom = 72.dp)) {
                itemsIndexed(diff.lines) { index, line ->
                    val hunk = hunks[index]
                    if (line.kind == DiffLineKind.HUNK && hunk != null) {
                        HunkBand(hunk, diff, picking, intents)
                    } else {
                        CodeLine(
                            line,
                            numberWidth,
                            if (diff.wrap) null else wide,
                            sideways,
                            pickable = diff.canPick && (line.kind == DiffLineKind.ADDED || line.kind == DiffLineKind.REMOVED),
                            onPick = { intents.diffToggleLine(index.toUInt()) },
                        )
                    }
                }
            }
        }
        if (diff.hunks.size > 1) {
            Column(
                Modifier
                    .align(Alignment.BottomEnd)
                    .padding(12.dp)
                    .runovaGlass(RoundedCornerShape(22.dp)),
            ) {
                RunovaIconButton(RunovaIcons.Up, "Previous change", {
                    val at = list.firstVisibleItemIndex
                    diff.hunks.lastOrNull { it.line.toInt() < at }?.let { scope.launch { list.animateScrollToItem(it.line.toInt()) } }
                })
                RunovaIconButton(RunovaIcons.Down, "Next change", {
                    val at = list.firstVisibleItemIndex
                    diff.hunks.firstOrNull { it.line.toInt() > at }?.let { scope.launch { list.animateScrollToItem(it.line.toInt()) } }
                })
            }
        }
    }
}

@Composable
private fun HunkBand(hunk: DiffHunkView, diff: GitDiffView, picking: Boolean, intents: GitIntents) {
    val colors = RunovaTheme.colors
    val theme = RunovaTokens.Terminal
    Row(
        Modifier
            .fillMaxWidth()
            .padding(top = if (hunk.index == 0u) 0.dp else 10.dp)
            .background(colors.primary.copy(alpha = 0.07f))
            .drawBehind {
                drawRect(colors.primary.copy(alpha = 0.25f), size = Size(size.width, 1.dp.toPx()))
            }
            .padding(start = 6.dp, end = 6.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (diff.canPick) {
            Box(
                Modifier
                    .size(40.dp)
                    .clip(CircleShape)
                    .clickable(role = Role.Checkbox) { intents.diffToggleHunk(hunk.index) }
                    .semantics {
                        contentDescription = "Pick ${hunk.spoken()}"
                        selected = hunk.selected
                    },
                contentAlignment = Alignment.Center,
            ) {
                PickMark(hunk.selected)
            }
        }
        Column(Modifier.weight(1f).padding(start = if (diff.canPick) 0.dp else 8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                RunovaText(hunk.title, style = RunovaType.label.copy(fontWeight = FontWeight.SemiBold), maxLines = 1)
                RunovaDiffStat(hunk.additions.toInt(), hunk.deletions.toInt(), blocks = false)
            }
            hunk.context?.let {
                BasicText(
                    it,
                    style = RunovaType.mono.copy(color = theme.brightBlack),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        if (diff.canPick && !picking) {
            for (action in diff.actions) {
                when (action) {
                    GitFileAction.STAGE -> RunovaChip(
                        "Stage",
                        { intents.diffAct(action, hunk.index) },
                        Modifier.semantics { contentDescription = "Stage ${hunk.spoken()}" },
                        icon = RunovaIcons.Add,
                        tone = ChipTone.Primary,
                    )
                    GitFileAction.UNSTAGE -> RunovaChip(
                        "Unstage",
                        { intents.diffAct(action, hunk.index) },
                        Modifier.semantics { contentDescription = "Unstage ${hunk.spoken()}" },
                        icon = RunovaIcons.Minus,
                    )
                    GitFileAction.DISCARD -> RunovaIconButton(
                        RunovaIcons.Eraser,
                        "Discard ${hunk.spoken()}",
                        { intents.diffAct(action, hunk.index) },
                        tint = colors.destructive,
                    )
                }
            }
        }
    }
}

@Composable
private fun PickMark(on: Boolean) {
    val colors = RunovaTheme.colors
    Box(
        Modifier
            .size(20.dp)
            .clip(CircleShape)
            .background(if (on) colors.primary else Color.Transparent)
            .border(1.5.dp, if (on) colors.primary else colors.mutedForeground.copy(alpha = 0.6f), CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        if (on) RunovaIcon(RunovaIcons.Check, size = 11.dp, color = colors.primaryForeground)
    }
}

@Composable
private fun CodeLine(
    line: DiffLineView,
    numberWidth: androidx.compose.ui.unit.Dp,
    codeWidth: androidx.compose.ui.unit.Dp?,
    sideways: androidx.compose.foundation.ScrollState,
    pickable: Boolean,
    onPick: () -> Unit,
) {
    val colors = RunovaTheme.colors
    val theme = RunovaTokens.Terminal
    val (fill, ink, sign) = when (line.kind) {
        DiffLineKind.ADDED -> Triple(theme.green.copy(alpha = if (line.selected) 0.34f else 0.14f), theme.foreground, "+")
        DiffLineKind.REMOVED -> Triple(theme.red.copy(alpha = if (line.selected) 0.34f else 0.14f), theme.foreground, "-")
        DiffLineKind.MARKER -> Triple(colors.warning.copy(alpha = 0.16f), colors.warning, " ")
        else -> Triple(Color.Transparent, theme.foreground.copy(alpha = 0.82f), " ")
    }
    val accent = when {
        line.selected -> colors.primary
        else -> Color.Transparent
    }
    val numberStyle = RunovaType.mono.copy(color = theme.brightBlack, textAlign = TextAlign.End)
    Row(
        Modifier
            .fillMaxWidth()
            .background(fill)
            .drawBehind { drawRect(accent, Offset.Zero, Size(3.dp.toPx(), size.height)) }
            .then(if (pickable) Modifier.clickable(onClick = onPick) else Modifier)
            .semantics { if (pickable) selected = line.selected }
            .padding(vertical = 1.dp),
    ) {
        BasicText(line.oldLine?.toString() ?: "", Modifier.width(numberWidth), style = numberStyle)
        BasicText(line.newLine?.toString() ?: "", Modifier.width(numberWidth), style = numberStyle)
        BasicText(
            sign,
            Modifier.width(18.dp),
            style = RunovaType.mono.copy(color = ink.copy(alpha = 0.7f), textAlign = TextAlign.Center),
        )
        val style = RunovaType.mono.copy(
            color = ink,
            fontWeight = if (line.kind == DiffLineKind.MARKER) FontWeight.Bold else FontWeight.Normal,
        )
        if (codeWidth == null) {
            BasicText(line.text, Modifier.weight(1f).padding(end = 8.dp), style = style)
        } else {
            Box(Modifier.weight(1f).horizontalScroll(sideways)) {
                BasicText(line.text, Modifier.width(codeWidth), style = style, softWrap = false)
            }
        }
    }
}

@Composable
private fun DiffBottomBar(diff: GitDiffView, intents: GitIntents) {
    val label = diff.selectionLabel
    when {
        diff.commit != null -> {}
        label != null -> Row(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 10.dp)
                .runovaGlass(RoundedCornerShape(18.dp))
                .padding(start = 4.dp, end = 10.dp, top = 6.dp, bottom = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            RunovaIconButton(RunovaIcons.Close, "Let go of the picked lines", intents.diffClearSelection)
            RunovaText(label, Modifier.weight(1f), style = RunovaType.label.copy(fontWeight = FontWeight.SemiBold))
            for (action in diff.actions) {
                when (action) {
                    GitFileAction.STAGE -> RunovaChip("Stage", { intents.diffAct(action, null) }, icon = RunovaIcons.Add, tone = ChipTone.Primary)
                    GitFileAction.UNSTAGE -> RunovaChip("Unstage", { intents.diffAct(action, null) }, icon = RunovaIcons.Minus)
                    GitFileAction.DISCARD -> RunovaChip("Discard", { intents.diffAct(action, null) }, icon = RunovaIcons.Eraser, tone = ChipTone.Danger)
                }
            }
        }
        diff.group == GitGroup.CONFLICT -> Row(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            RunovaButton("Keep mine", { intents.resolve(diff.path, "ours") }, Modifier.weight(1f), kind = ButtonKind.Soft)
            RunovaButton("Keep theirs", { intents.resolve(diff.path, "theirs") }, Modifier.weight(1f), kind = ButtonKind.Soft)
            FixConflictChip(diff.path, intents)
        }
        diff.loading -> {}
        else -> Row(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            when (diff.group) {
                GitGroup.STAGED -> RunovaButton(
                    "Unstage file",
                    { intents.unstage(listOf(diff.path)) },
                    Modifier.weight(1f),
                    kind = ButtonKind.Soft,
                    icon = RunovaIcons.Minus,
                )
                else -> {
                    RunovaButton(
                        "Discard file",
                        { intents.discard(diff.path, diff.group) },
                        Modifier.weight(1f),
                        kind = ButtonKind.Danger,
                        icon = RunovaIcons.Eraser,
                    )
                    RunovaButton(
                        "Stage file",
                        { intents.stage(listOf(diff.path)) },
                        Modifier.weight(1.3f),
                        icon = RunovaIcons.Add,
                    )
                }
            }
        }
    }
}

@Composable
private fun ImageDiff(name: String, before: GitImageSideView?, after: GitImageSideView?) {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        PictureCard("Before", "$name before", before, "New picture")
        PictureCard("After", "$name after", after, "Deleted")
    }
}

@Composable
private fun PictureCard(title: String, description: String, side: GitImageSideView?, missing: String) {
    val colors = RunovaTheme.colors
    val bitmap = remember(side?.bytes) {
        side?.bytes?.let { BitmapFactory.decodeByteArray(it, 0, it.size)?.asImageBitmap() }
    }
    Column(
        Modifier.fillMaxWidth().runovaGlass(RoundedCornerShape(16.dp)).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            RunovaText(title, Modifier.weight(1f), style = RunovaType.label.copy(fontWeight = FontWeight.SemiBold))
            side?.let { RunovaText(it.label, style = RunovaType.small, color = colors.mutedForeground) }
        }
        val checker = colors.foreground.copy(alpha = 0.06f)
        Box(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 120.dp, max = 280.dp)
                .clip(RoundedCornerShape(10.dp))
                .drawBehind {
                    // A checkerboard behind the picture, so see-through parts read as see-through.
                    val cell = 10.dp.toPx()
                    var y = 0f
                    var row = 0
                    while (y < size.height) {
                        var x = if (row % 2 == 0) 0f else cell
                        while (x < size.width) {
                            drawRect(checker, Offset(x, y), Size(cell, cell))
                            x += cell * 2
                        }
                        y += cell
                        row++
                    }
                },
            contentAlignment = Alignment.Center,
        ) {
            when {
                side == null -> RunovaText(missing, style = RunovaType.small, color = colors.mutedForeground)
                bitmap == null -> RunovaText("This picture can't be shown.", style = RunovaType.small, color = colors.mutedForeground)
                // As wide as the card, at the picture's own shape, and never taller than the card allows.
                else -> Image(
                    bitmap,
                    description,
                    Modifier
                        .padding(8.dp)
                        .heightIn(max = 264.dp)
                        .aspectRatio(bitmap.width.toFloat() / bitmap.height.coerceAtLeast(1), matchHeightConstraintsFirst = true)
                        .fillMaxWidth(),
                    contentScale = ContentScale.Fit,
                    filterQuality = FilterQuality.None,
                )
            }
        }
    }
}
