package com.runovahq.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.runovahq.app.design.BadgeTone
import com.runovahq.app.design.ButtonKind
import com.runovahq.app.design.ChipTone
import com.runovahq.app.design.MonoFamily
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaChip
import com.runovahq.app.design.RunovaEmptyState
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIconTile
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaListRow
import com.runovahq.app.design.RunovaScreen
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTextField
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaTokens
import com.runovahq.app.design.RunovaType
import uniffi.runova_ffi.FrameView
import uniffi.runova_ffi.LineView
import uniffi.runova_ffi.RunView
import uniffi.runova_ffi.TerminalProcessView
import uniffi.runova_ffi.TerminalView

/** The width of a JetBrains Mono cell, in ems. */
private const val CELL_WIDTH_EM = 0.6f
private const val LINE_HEIGHT_EM = 1.3f
private const val SMALLEST_CELL_DP = 7f
private const val LARGEST_CELL_DP = 13f

/**
 * Fit to the width first, then two larger sizes for reading on a small screen, as a scale on the
 * fitted size and a smallest size each. A wide terminal fits at the smallest size, so a scale
 * alone would leave it as it was; then the line scrolls sideways.
 */
private val TEXT_SIZES = listOf(1f to 0f, 1.25f to 10f, 1.5f to 13f)
private const val LARGEST_ZOOMED_DP = 20f

/** Far enough to reach the live screen from anywhere in the history. */
private const val BACK_TO_LIVE = -1_000_000

private data class TerminalKey(val label: String, val data: String, val icon: String? = null, val name: String = label)

/** Grouped as a keyboard has them: the escapes, the arrows, then Enter. */
private val TerminalKeyGroups = listOf(
    listOf(
        TerminalKey("Esc", "\u001b"),
        TerminalKey("Tab", "\t"),
        TerminalKey("Ctrl C", "\u0003"),
        TerminalKey("Ctrl D", "\u0004"),
    ),
    listOf(
        TerminalKey("", "\u001b[D", RunovaIcons.Left, "Left"),
        TerminalKey("", "\u001b[A", RunovaIcons.Push, "Up"),
        TerminalKey("", "\u001b[B", RunovaIcons.Pull, "Down"),
        TerminalKey("", "\u001b[C", RunovaIcons.Right, "Right"),
    ),
    listOf(TerminalKey("Enter", "\r")),
)

@Composable
fun TerminalScreen(
    terminal: TerminalView,
    processes: List<TerminalProcessView>,
    error: String?,
    intents: AppIntents,
) {
    var showProcesses by remember(terminal.sessionId) { mutableStateOf(false) }
    var textSize by rememberSaveable(terminal.sessionId) { mutableIntStateOf(0) }
    RunovaScreen(
        terminal.title,
        subtitle = terminal.detail,
        onBack = intents.closeTerminal,
        trailing = {
            Row(Modifier.padding(end = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                if (!showProcesses) {
                    BarButton(
                        "Text size",
                        on = textSize > 0,
                        onClick = { textSize = (textSize + 1) % TEXT_SIZES.size },
                    ) {
                        RunovaText(
                            "Aa",
                            style = RunovaType.labelStrong,
                            color = if (textSize > 0) RunovaTheme.colors.primary else RunovaTheme.colors.foreground,
                        )
                    }
                }
                BarButton(
                    if (showProcesses) "Screen" else "Processes",
                    on = showProcesses,
                    onClick = {
                        if (!showProcesses) intents.loadProcesses(terminal.sessionId)
                        showProcesses = !showProcesses
                    },
                ) {
                    RunovaIcon(
                        if (showProcesses) RunovaIcons.Terminal else RunovaIcons.Processes,
                        size = 14.dp,
                        color = if (showProcesses) RunovaTheme.colors.primary else RunovaTheme.colors.foreground,
                    )
                }
            }
        },
    ) {
        // After the bar, so the key leaves the process list before it leaves the terminal.
        BackHandler(enabled = showProcesses) { showProcesses = false }
        Box(Modifier.weight(1f).fillMaxWidth()) {
            if (showProcesses) {
                ProcessList(processes)
            } else {
                TerminalBody(terminal.frame, TEXT_SIZES[textSize], intents.terminalScroll)
                if (terminal.scrolled) {
                    RunovaChip(
                        "Back to live",
                        { intents.terminalScroll(BACK_TO_LIVE) },
                        Modifier.align(Alignment.BottomEnd).padding(12.dp),
                        icon = RunovaIcons.Pull,
                        tone = ChipTone.Primary,
                    )
                }
            }
        }
        error?.let { ErrorLine(it, intents.dismissError) }
        if (terminal.ended) {
            EndedBar(terminal.endReason ?: "This terminal has ended.", intents.closeTerminal)
        } else {
            TerminalInput(intents.terminalInput)
        }
    }
}

/** A round button on the top bar, with its name for screen readers. */
@Composable
private fun BarButton(name: String, on: Boolean, onClick: () -> Unit, content: @Composable () -> Unit) {
    val colors = RunovaTheme.colors
    Box(
        Modifier
            .size(40.dp)
            .clip(CircleShape)
            .background(if (on) colors.primary.copy(alpha = 0.14f) else colors.foreground.copy(alpha = 0.05f))
            .clickable(role = Role.Button, onClick = onClick)
            .semantics {
                contentDescription = name
                selected = on
            },
        contentAlignment = Alignment.Center,
    ) { content() }
}

@Composable
private fun EndedBar(reason: String, onLeave: () -> Unit) {
    val colors = RunovaTheme.colors
    Row(
        Modifier
            .fillMaxWidth()
            .background(colors.foreground.copy(alpha = 0.03f))
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        RunovaIconTile(RunovaIcons.Stop, BadgeTone.Neutral, size = 34.dp)
        RunovaText(reason, Modifier.weight(1f), style = RunovaType.small, color = colors.mutedForeground, maxLines = 3)
        RunovaButton("Back to CLIs", onLeave, kind = ButtonKind.Soft)
    }
}

@Composable
private fun ProcessList(processes: List<TerminalProcessView>) {
    if (processes.isEmpty()) {
        RunovaEmptyState(RunovaIcons.Processes, "No processes", "Nothing is running in this terminal right now.")
        return
    }
    LazyColumn(contentPadding = PaddingValues(16.dp)) {
        items(processes) {
            RunovaListRow(title = it.name, detail = "${it.cpuLabel} CPU, ${it.memoryLabel}", icon = RunovaIcons.Cpu)
        }
    }
}

@Composable
private fun TerminalInput(onInput: (String) -> Unit) {
    val colors = RunovaTheme.colors
    var text by remember { mutableStateOf("") }
    // An empty line still sends Enter, which answers most of what a CLI asks.
    val send = {
        onInput(text + "\r")
        text = ""
    }
    Column(
        Modifier
            .fillMaxWidth()
            .background(colors.foreground.copy(alpha = 0.03f))
            .padding(top = 8.dp, bottom = 10.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        KeyBar(onInput)
        Row(
            Modifier.padding(horizontal = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            RunovaTextField(
                text,
                { text = it },
                "Type a command",
                Modifier.weight(1f),
                icon = RunovaIcons.Terminal,
                label = "Command",
                onDone = send,
            )
            Box(
                Modifier
                    .size(44.dp)
                    .clip(CircleShape)
                    .background(colors.primary)
                    .clickable(role = Role.Button, onClick = send)
                    .semantics { contentDescription = "Send" },
                contentAlignment = Alignment.Center,
            ) { RunovaIcon(RunovaIcons.Send, size = 15.dp, color = colors.primaryForeground) }
        }
    }
}

/** Keys a phone keyboard lacks, as key caps that scroll sideways, fading where there are more. */
@Composable
private fun KeyBar(onInput: (String) -> Unit) {
    val colors = RunovaTheme.colors
    val scroll = rememberScrollState()
    Box(Modifier.fillMaxWidth()) {
        Row(
            Modifier.horizontalScroll(scroll).padding(horizontal = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            TerminalKeyGroups.forEachIndexed { index, group ->
                if (index > 0) {
                    Box(Modifier.padding(horizontal = 2.dp).width(1.dp).height(20.dp).background(colors.foreground.copy(alpha = 0.1f)))
                }
                group.forEach { key -> KeyCap(key) { onInput(key.data) } }
            }
        }
        val fade = colors.background
        if (scroll.value > 0) {
            Box(
                Modifier.align(Alignment.CenterStart).width(18.dp).height(36.dp)
                    .background(Brush.horizontalGradient(listOf(fade, Color.Transparent))),
            )
        }
        if (scroll.value < scroll.maxValue) {
            Box(
                Modifier.align(Alignment.CenterEnd).width(24.dp).height(36.dp)
                    .background(Brush.horizontalGradient(listOf(Color.Transparent, fade))),
            )
        }
    }
}

@Composable
private fun KeyCap(key: TerminalKey, onClick: () -> Unit) {
    val colors = RunovaTheme.colors
    val shape = RoundedCornerShape(9.dp)
    Box(
        Modifier
            .heightIn(min = 36.dp)
            .widthIn(min = 40.dp)
            .clip(shape)
            .background(colors.foreground.copy(alpha = 0.07f))
            .border(1.dp, colors.foreground.copy(alpha = 0.09f), shape)
            .clickable(role = Role.Button, onClick = onClick)
            .then(if (key.icon != null) Modifier.semantics { contentDescription = key.name } else Modifier)
            .padding(horizontal = 11.dp),
        contentAlignment = Alignment.Center,
    ) {
        if (key.icon != null) {
            RunovaIcon(key.icon, size = 12.dp, color = colors.foreground.copy(alpha = 0.85f))
        } else {
            RunovaText(
                key.label,
                style = TextStyle(fontFamily = MonoFamily, fontSize = 12.sp, fontWeight = FontWeight.Medium),
                color = colors.foreground.copy(alpha = 0.9f),
                maxLines = 1,
            )
        }
    }
}

private fun paint(color: UInt?, fallback: Color) =
    color?.let { Color(0xFF000000L or it.toLong()) } ?: fallback

private fun annotated(line: LineView, foreground: Color, background: Color, cursor: Color): AnnotatedString =
    buildAnnotatedString {
        line.runs.forEach { run -> withStyle(styleOf(run, foreground, background, cursor)) { append(run.text) } }
    }

private fun styleOf(run: RunView, foreground: Color, background: Color, cursor: Color): SpanStyle {
    var ink = paint(run.fg, foreground)
    var fill = run.bg?.let { paint(it, background) }
    if (run.inverse) {
        val swapped = fill ?: background
        fill = ink
        ink = swapped
    }
    if (run.cursor) {
        fill = cursor
        ink = background
    }
    return SpanStyle(
        color = ink,
        background = fill ?: Color.Unspecified,
        fontWeight = if (run.bold) FontWeight.Bold else null,
        fontStyle = if (run.italic) FontStyle.Italic else null,
        textDecoration = if (run.underline) TextDecoration.Underline else null,
    )
}

/**
 * Sits at the top while it fits and keeps its bottom in view once it is taller, so the prompt and
 * the cursor are on screen however many rows the computer's terminal has.
 */
private fun Modifier.keepBottomInView() = layout { measurable, constraints ->
    val placeable = measurable.measure(constraints.copy(minHeight = 0, maxHeight = Constraints.Infinity))
    val height = if (constraints.hasBoundedHeight) constraints.maxHeight else placeable.height
    layout(placeable.width, height) { placeable.place(0, minOf(0, height - placeable.height)) }
}

/** Fits the computer's screen to the phone. The computer's own size is never changed. */
@Composable
private fun TerminalBody(frame: FrameView, zoom: Pair<Float, Float>, onScroll: (Int) -> Unit) {
    val theme = RunovaTokens.Terminal
    BoxWithConstraints(
        Modifier
            .fillMaxSize()
            .background(theme.background)
            .clipToBounds()
            .padding(horizontal = 10.dp, vertical = 8.dp),
    ) {
        if (frame.rows.toInt() == 0) {
            RunovaText(
                "Connecting to the terminal…",
                Modifier.align(Alignment.Center),
                style = RunovaType.small,
                color = theme.foreground.copy(alpha = 0.55f),
            )
            return@BoxWithConstraints
        }
        val fit = (maxWidth.value / (frame.cols.toInt() * CELL_WIDTH_EM)).coerceIn(SMALLEST_CELL_DP, LARGEST_CELL_DP)
        val (scale, smallest) = zoom
        val cell = maxOf(fit * scale, smallest).coerceAtMost(LARGEST_ZOOMED_DP)
        val density = LocalDensity.current
        val style = with(density) {
            TextStyle(
                fontFamily = MonoFamily,
                fontSize = cell.dp.toSp(),
                lineHeight = (cell * LINE_HEIGHT_EM).dp.toSp(),
            )
        }
        val linePx = with(density) { (cell * LINE_HEIGHT_EM).dp.toPx() }
        var dragged by remember { mutableFloatStateOf(0f) }
        Box(
            Modifier
                .fillMaxSize()
                .pointerInput(linePx) {
                    detectVerticalDragGestures { _, amount ->
                        dragged += amount
                        val lines = (dragged / linePx).toInt()
                        if (lines != 0) {
                            dragged -= lines * linePx
                            onScroll(lines)
                        }
                    }
                },
        ) {
            Column(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).keepBottomInView()) {
                frame.lines.forEach { line ->
                    BasicText(
                        annotated(line, theme.foreground, theme.background, theme.cursor),
                        style = style,
                        maxLines = 1,
                        softWrap = false,
                    )
                }
            }
        }
    }
}
