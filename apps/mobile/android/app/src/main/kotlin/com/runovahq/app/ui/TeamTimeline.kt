package com.runovahq.app.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.coerceAtLeast
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.max
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import com.runovahq.app.ui.boards.IconButton
import uniffi.runova_ffi.TeamBar
import uniffi.runova_ffi.TeamMark
import uniffi.runova_ffi.TeamStage
import uniffi.runova_ffi.TeamTimelineRow
import uniffi.runova_ffi.TeamTimelineView

/*
 * A run as the desktop's score (E150): a line for everyone on the team, time from left to right, a
 * bar for every stretch of work. The names stay in place and the time scrolls. A screen reader
 * hears each line as the list of what that agent did.
 */

/** Places go from 0 to this over the width. */
private const val WIDTH = 10_000f
private val BAR = 22.dp
private val MARK = 9.dp

/** How large the parts that hold text are, which is larger for someone who reads large text. */
private class Sizes(scale: Float) {
    val row = 50.dp * scale
    val names = 112.dp * scale.coerceAtMost(1.5f)

    /** What a time under the lines needs, so that a long run scrolls rather than shrinks. */
    val time = 62.dp * scale
}

@Composable
private fun sizes() = Sizes(LocalDensity.current.fontScale.coerceIn(1f, 2f))

/** The same on every theme, as on the desktop. */
internal fun stageColor(stage: TeamStage): Color = when (stage) {
    TeamStage.TESTS -> Color.hsl(199f, 0.85f, 0.46f)
    TeamStage.BUILD -> Color.hsl(152f, 0.62f, 0.40f)
    TeamStage.REVIEW -> Color.hsl(268f, 0.65f, 0.60f)
}

@Composable
internal fun TeamTimeline(timeline: TeamTimelineView, onTerminal: (String) -> Unit, onTask: (String) -> Unit) {
    val sizes = sizes()
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(Modifier.fillMaxWidth()) {
            Column(Modifier.width(sizes.names)) {
                timeline.rows.forEach { row -> RowName(row, sizes.row, onTerminal) }
            }
            BoxWithConstraints(Modifier.weight(1f).clipToBounds()) {
                val width = max(maxWidth, sizes.time * timeline.times.size)
                // What goes on now is at the right edge, so that is where it opens.
                val scroll = rememberScrollState(if (timeline.live) Int.MAX_VALUE else 0)
                Column(Modifier.horizontalScroll(scroll).width(width).clearAndSetSemantics { }) {
                    Box {
                        Behind(timeline, width, sizes.row)
                        Column { timeline.rows.forEach { row -> Line(row, width, sizes.row, onTask) } }
                    }
                    Times(timeline, width)
                }
            }
        }
        Legend()
    }
}

private fun Dp.at(place: UInt): Dp = this * (place.toInt() / WIDTH)

@Composable
private fun RowName(row: TeamTimelineRow, height: Dp, onTerminal: (String) -> Unit) {
    val colors = RunovaTheme.colors
    Row(Modifier.height(height).fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).clearAndSetSemantics { contentDescription = row.spoken }) {
            RunovaText(row.name, style = RunovaType.labelStrong, maxLines = 1)
            RunovaText(
                row.status.label,
                style = RunovaType.caption,
                color = if (row.status.live) colors.primary else toneInk(row.status.tone),
                maxLines = 2,
            )
        }
        row.terminal?.let { terminal ->
            IconButton(RunovaIcons.Terminal, "Open the terminal of ${row.name}", ink = colors.mutedForeground) {
                onTerminal(terminal)
            }
        }
    }
}

/** Folded waits, the lines themselves, and one through everybody's part where a task was merged. */
@Composable
private fun Behind(timeline: TeamTimelineView, width: Dp, row: Dp) {
    val colors = RunovaTheme.colors
    Canvas(Modifier.width(width).height(row * timeline.rows.size)) {
        val hatch = colors.foreground.copy(alpha = 0.08f)
        timeline.rests.forEach { rest ->
            val from = size.width * rest.from.toInt() / WIDTH
            val to = size.width * rest.to.toInt() / WIDTH
            val slope = to - from
            clipRect(left = from, right = to) {
                var y = 0f
                while (y < size.height + slope) {
                    drawLine(hatch, Offset(from, y), Offset(to, y - slope), 1.5.dp.toPx())
                    y += 7.dp.toPx()
                }
            }
        }
        timeline.rows.indices.forEach { index ->
            val y = (row * index + row / 2).toPx()
            drawLine(colors.foreground.copy(alpha = 0.1f), Offset(0f, y), Offset(size.width, y), 1.dp.toPx())
        }
        timeline.rows.flatMap { it.marks }.filter { it.kind == TeamMark.MERGED }.forEach { mark ->
            val x = size.width * mark.at.toInt() / WIDTH
            drawLine(colors.foreground.copy(alpha = 0.22f), Offset(x, 0f), Offset(x, size.height), 1.dp.toPx())
        }
        if (timeline.live) {
            val x = size.width - 1.dp.toPx()
            drawLine(colors.primary, Offset(x, 0f), Offset(x, size.height), 2.dp.toPx())
        }
    }
}

@Composable
private fun Line(row: TeamTimelineRow, width: Dp, height: Dp, onTask: (String) -> Unit) {
    Box(Modifier.width(width).height(height)) {
        row.bars.forEach { bar -> Bar(bar, width, Modifier.align(Alignment.CenterStart)) { onTask(bar.task) } }
        row.marks.forEach { mark ->
            val x = (width.at(mark.at) - MARK / 2).coerceAtLeast(0.dp)
            Mark(mark.kind, Modifier.align(Alignment.CenterStart).offset(x = x))
        }
    }
}

@Composable
private fun Bar(bar: TeamBar, width: Dp, modifier: Modifier, onClick: () -> Unit) {
    val color = stageColor(bar.stage)
    val length = (width.at(bar.to) - width.at(bar.from)).coerceAtLeast(3.dp)
    val shape = RoundedCornerShape(5.dp)
    Box(
        modifier
            .offset(x = width.at(bar.from))
            .width(length)
            .height(BAR)
            .clip(shape)
            // So the line behind does not show through.
            .background(RunovaTheme.colors.background)
            .background(color.copy(alpha = 0.28f))
            .border(1.5.dp, color, shape)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.CenterStart,
    ) {
        if (length >= 40.dp) {
            RunovaText(
                bar.task,
                Modifier.padding(horizontal = 6.dp),
                RunovaType.mono.copy(fontSize = RunovaType.caption.fontSize * 0.86f),
                maxLines = 1,
            )
        }
    }
}

/** The shape says what it is, so that nobody has to tell the colors apart. */
@Composable
private fun Mark(kind: TeamMark, modifier: Modifier = Modifier) {
    val colors = RunovaTheme.colors
    val base = modifier.size(MARK)
    fun ring(ink: Color) = base.clip(CircleShape).background(colors.background).border(2.dp, ink, CircleShape)
    fun diamond(ink: Color) = base.rotate(45f).padding(1.dp).clip(RoundedCornerShape(1.5.dp)).background(ink)
    fun dot(ink: Color) = base.clip(CircleShape).background(ink)
    Box(
        when (kind) {
            TeamMark.RED -> ring(colors.destructive)
            TeamMark.GREEN -> dot(colors.success)
            TeamMark.SETBACK -> diamond(colors.warning)
            TeamMark.QUESTION -> ring(colors.warning)
            TeamMark.ANSWER -> dot(colors.foreground.copy(alpha = 0.7f))
            TeamMark.MERGED -> base.clip(RoundedCornerShape(2.dp)).background(colors.foreground.copy(alpha = 0.75f))
            TeamMark.PLAN -> diamond(colors.foreground.copy(alpha = 0.5f))
            TeamMark.PROBLEM -> diamond(colors.destructive)
            TeamMark.MESSAGE, TeamMark.OTHER -> dot(colors.foreground.copy(alpha = 0.4f))
        },
    )
}

@Composable
private fun Times(timeline: TeamTimelineView, width: Dp) {
    Box(Modifier.width(width)) {
        timeline.times.forEach { time ->
            RunovaText(
                time.label,
                Modifier.offset(x = width.at(time.at)),
                RunovaType.caption,
                RunovaTheme.colors.mutedForeground,
                maxLines = 1,
            )
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Legend() {
    // The lines say all of this in words already.
    FlowRow(
        Modifier.clearAndSetSemantics { },
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        listOf(TeamStage.TESTS to "Tests", TeamStage.BUILD to "Build", TeamStage.REVIEW to "Review").forEach { (stage, name) ->
            Key(name) { Box(Modifier.size(width = 14.dp, height = 8.dp).clip(RoundedCornerShape(3.dp)).background(stageColor(stage))) }
        }
        listOf(
            TeamMark.RED to "New tests fail, as they should",
            TeamMark.GREEN to "Tests pass",
            TeamMark.QUESTION to "Asked something",
            TeamMark.SETBACK to "Sent back",
        ).forEach { (mark, name) -> Key(name) { Mark(mark) } }
    }
}

@Composable
private fun Key(name: String, sign: @Composable () -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
        sign()
        RunovaText(name, style = RunovaType.caption, color = RunovaTheme.colors.mutedForeground)
    }
}
