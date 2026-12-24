package com.runovahq.app.ui.boards

import android.graphics.BitmapFactory
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.runovahq.app.design.ButtonKind
import com.runovahq.app.design.ChipTone
import com.runovahq.app.design.MonoFamily
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaChip
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaTopBar
import com.runovahq.app.design.RunovaType
import com.runovahq.app.ui.ComposerIntents
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import uniffi.runova_ffi.BoardIntent
import uniffi.runova_ffi.ChoiceView
import uniffi.runova_ffi.DueChip
import uniffi.runova_ffi.DueTone
import uniffi.runova_ffi.LabelView
import uniffi.runova_ffi.PersonChip
import uniffi.runova_ffi.TextBlock
import uniffi.runova_ffi.TextBlockKind
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.TextStyle
import java.util.Locale

/** What the board screens can ask for (E144). Nearly all of it is one intent to the core. */
data class BoardIntents(
    val act: (BoardIntent) -> Unit = {},
    /** The bytes of a picture whose key the core says is here. */
    val picture: (String) -> ByteArray? = { null },
    /** Opens the system's file picker and puts what is picked on the open card. */
    val attach: () -> Unit = {},
    /** The same for a picture behind the open board. */
    val pickBackground: () -> Unit = {},
    /** Picks an export and makes a board of it. */
    val import: (teamId: Long, private: Boolean) -> Unit = { _, _ -> },
    val mentions: (String, List<PersonChip>) -> List<PersonChip> = { _, _ -> emptyList() },
    val shareLink: (String) -> Unit = {},
    /** The files of a new card, picked for the board with this id. */
    val newCard: ComposerIntents = ComposerIntents(),
)

internal val LocalBoardPicture = compositionLocalOf<(String) -> ByteArray?> { { null } }

// ---- Paint: what the color names of a board look like. The same values as the website's.

internal data class Paint(val solid: Color, val ink: Color)

private val Paints = mapOf(
    "green" to Paint(Color(0xFF3ECF8E), Color(0xFF04261A)),
    "yellow" to Paint(Color(0xFFF2C94C), Color(0xFF2E2300)),
    "orange" to Paint(Color(0xFFFF9F5A), Color(0xFF331600)),
    "red" to Paint(Color(0xFFFF7B72), Color(0xFF2E0502)),
    "purple" to Paint(Color(0xFFB197FC), Color(0xFF150735)),
    "blue" to Paint(Color(0xFF74A9FF), Color(0xFF03152F)),
    "sky" to Paint(Color(0xFF63D2F0), Color(0xFF03262F)),
    "lime" to Paint(Color(0xFFA9D65C), Color(0xFF1A2703)),
    "pink" to Paint(Color(0xFFF58CCB), Color(0xFF380322)),
    "gray" to Paint(Color(0xFFA3AAB8), Color(0xFF12151C)),
)

internal fun paintOf(name: String?): Paint = Paints[name] ?: Paints.getValue("gray")

private class Glow(val x: Float, val y: Float, val color: Color)

private class Surface(val from: Color, val to: Color, vararg val glows: Glow)

private val Surfaces = mapOf(
    "runova" to Surface(Color(0xFF0B3D29), Color(0xFF07130E), Glow(0.85f, 0f, Color(0x3300E673))),
    "slate" to Surface(Color(0xFF262B36), Color(0xFF15181F)),
    "ocean" to Surface(Color(0xFF154A7D), Color(0xFF0B2745)),
    "plum" to Surface(Color(0xFF543073), Color(0xFF29163D)),
    "ember" to Surface(Color(0xFF7D3222), Color(0xFF3B1510)),
    "sand" to Surface(Color(0xFF6B5331), Color(0xFF342817)),
    "dawn" to Surface(Color(0xFF4A2F63), Color(0xFF241A3D), Glow(0.85f, 0f, Color(0x99E0785A)), Glow(0.1f, 1f, Color(0xCC8A3F8A))),
    "aurora" to Surface(Color(0xFF10303A), Color(0xFF0A1826), Glow(0.2f, 0f, Color(0x991FB987)), Glow(0.9f, 0.3f, Color(0x992F6FD6))),
    "dusk" to Surface(Color(0xFF232A5C), Color(0xFF15152F), Glow(0.5f, 1.1f, Color(0x99D1604F)), Glow(0f, 0f, Color(0xB33B4CB8))),
    "lagoon" to Surface(Color(0xFF0F3F55), Color(0xFF08202F), Glow(0.8f, 0.1f, Color(0x9922B8C9)), Glow(0.1f, 0.9f, Color(0xCC1C6F9E))),
    "meadow" to Surface(Color(0xFF24502F), Color(0xFF10261A), Glow(0.15f, 0.1f, Color(0x808FBF4A)), Glow(0.9f, 0.9f, Color(0x991F8A62))),
    "nebula" to Surface(Color(0xFF2C1D57), Color(0xFF130E2B), Glow(0.75f, 0.2f, Color(0x99C04FB5)), Glow(0.15f, 0.8f, Color(0xB35A4BE0))),
)

/** The background of a board. Dark enough for white text in either theme. */
internal fun Modifier.boardBackground(name: String): Modifier = drawBehind {
    val surface = Surfaces[name] ?: Surfaces.getValue("runova")
    drawRect(Brush.linearGradient(listOf(surface.from, surface.to), Offset.Zero, Offset(size.width * 0.5f, size.height)))
    for (glow in surface.glows) {
        val center = Offset(size.width * glow.x, size.height * glow.y)
        val radius = maxOf(size.width, size.height) * 0.65f
        drawRect(Brush.radialGradient(listOf(glow.color, Color.Transparent), center, radius))
    }
}

/** A picture the core has, decoded off the main thread. Null until it is. */
@Composable
internal fun boardPicture(key: String?, ready: List<String>): ImageBitmap? {
    val read = LocalBoardPicture.current
    val here = key != null && key in ready
    val picture by produceState<ImageBitmap?>(null, key, here) {
        value = if (!here || key == null) {
            null
        } else {
            withContext(Dispatchers.Default) {
                read(key)?.let { BitmapFactory.decodeByteArray(it, 0, it.size) }?.asImageBitmap()
            }
        }
    }
    return picture
}

/** The board's background, with its picture over it when it has one. */
@Composable
internal fun BoardBackdrop(name: String, picture: String?, ready: List<String>, modifier: Modifier = Modifier, content: @Composable BoxScope.() -> Unit) {
    Box(modifier.boardBackground(name)) {
        boardPicture(picture, ready)?.let {
            Image(it, contentDescription = null, Modifier.matchParentSize(), contentScale = ContentScale.Crop)
            // Keeps white text readable on any picture.
            Box(Modifier.matchParentSize().background(Color.Black.copy(alpha = 0.38f)))
        }
        content()
    }
}

// ---- Small pieces

@Composable
internal fun LabelPill(label: LabelView, modifier: Modifier = Modifier) {
    val paint = paintOf(label.color)
    Box(modifier.clip(CircleShape).background(paint.solid).padding(horizontal = 9.dp, vertical = 2.dp), contentAlignment = Alignment.Center) {
        RunovaText(label.name, style = RunovaType.caption.copy(fontWeight = FontWeight.SemiBold), color = paint.ink, maxLines = 1)
    }
}

/** A person as their initials on the color they have everywhere. */
@Composable
internal fun PersonDot(person: PersonChip, size: Dp = 24.dp, modifier: Modifier = Modifier) {
    val paint = paintOf(person.color)
    Box(modifier.size(size).clip(CircleShape).background(paint.solid), contentAlignment = Alignment.Center) {
        RunovaText(
            person.initials,
            style = RunovaType.caption.copy(fontSize = with(LocalDensity.current) { (size * 0.38f).toSp() }, fontWeight = FontWeight.Bold, letterSpacing = 0.sp),
            color = paint.ink,
            maxLines = 1,
        )
    }
}

@Composable
internal fun inkOf(tone: DueTone): Color {
    val colors = RunovaTheme.colors
    return when (tone) {
        DueTone.DONE -> colors.success
        DueTone.OVERDUE -> colors.severityCritical
        DueTone.SOON -> colors.warning
        DueTone.PLAIN -> colors.mutedForeground
    }
}

@Composable
internal fun DuePill(due: DueChip, modifier: Modifier = Modifier) {
    val ink = inkOf(due.tone)
    val filled = due.tone != DueTone.PLAIN
    Row(
        modifier
            .clip(CircleShape)
            .background(if (filled) ink.copy(alpha = 0.14f) else Color.Transparent)
            .padding(horizontal = if (filled) 7.dp else 0.dp, vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        RunovaIcon(if (due.tone == DueTone.DONE) RunovaIcons.Success else RunovaIcons.Clock, size = 10.dp, color = ink)
        RunovaText(due.text, style = RunovaType.caption, color = ink, maxLines = 1)
    }
}

/** The round box in front of a thing that can be done. */
@Composable
internal fun DoneCircle(done: Boolean, label: String, enabled: Boolean = true, onChange: (Boolean) -> Unit) {
    val colors = RunovaTheme.colors
    Box(
        Modifier
            .size(40.dp)
            .clip(CircleShape)
            .clickable(enabled = enabled, role = Role.Checkbox) { onChange(!done) }
            .semantics {
                contentDescription = label
                selected = done
            },
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier
                .size(21.dp)
                .clip(CircleShape)
                .background(if (done) colors.success else Color.Transparent)
                .border(1.5.dp, if (done) colors.success else colors.mutedForeground.copy(alpha = 0.6f), CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            if (done) RunovaIcon(RunovaIcons.Check, size = 11.dp, color = colors.background)
        }
    }
}

/** A round button with only an icon. `label` is what a screen reader says. */
@Composable
internal fun IconButton(icon: String, label: String, modifier: Modifier = Modifier, ink: Color = RunovaTheme.colors.foreground, fill: Color = Color.Transparent, onClick: () -> Unit) {
    Box(
        modifier
            .size(40.dp)
            .clip(CircleShape)
            .background(fill)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) { RunovaIcon(icon, size = 15.dp, color = ink) }
}

/** A row of a menu or a sheet. */
@Composable
internal fun MenuRow(
    title: String,
    icon: String? = null,
    detail: String? = null,
    danger: Boolean = false,
    picked: Boolean? = null,
    leading: (@Composable () -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
    onClick: () -> Unit,
) {
    val colors = RunovaTheme.colors
    val ink = if (danger) colors.severityCritical else colors.foreground
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .clickable(role = Role.Button, onClick = onClick)
            .then(if (picked != null) Modifier.semantics { selected = picked } else Modifier)
            .heightIn(min = 46.dp)
            .padding(horizontal = 10.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        leading?.invoke()
        if (icon != null) RunovaIcon(icon, size = 16.dp, color = if (danger) ink else colors.mutedForeground)
        Column(Modifier.weight(1f)) {
            RunovaText(title, style = RunovaType.label, color = ink, maxLines = 2)
            if (detail != null) RunovaText(detail, style = RunovaType.small, color = colors.mutedForeground, maxLines = 2)
        }
        trailing?.invoke()
        if (picked == true) RunovaIcon(RunovaIcons.Check, size = 14.dp, color = colors.primary)
    }
}

/** A heading inside a sheet. */
@Composable
internal fun SmallTitle(text: String, modifier: Modifier = Modifier) {
    RunovaText(
        text,
        modifier.padding(top = 10.dp, bottom = 2.dp).semantics { heading() },
        RunovaType.small.copy(fontWeight = FontWeight.SemiBold),
        RunovaTheme.colors.mutedForeground,
    )
}

/** Keeps taps from what is under it. It is no button, so a screen reader still reads every part. */
internal fun Modifier.holdsTaps(): Modifier = pointerInput(Unit) { detectTapGestures { } }

/** A panel that rises from the bottom over what is on show. */
@Composable
internal fun Sheet(title: String, onClose: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    val colors = RunovaTheme.colors
    val shape = RoundedCornerShape(topStart = 22.dp, topEnd = 22.dp)
    BackHandler(onBack = onClose)
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
        // Beside the sheet and not around it, or a screen reader would read the sheet as one button.
        Box(
            Modifier
                .matchParentSize()
                .background(Color.Black.copy(alpha = 0.55f))
                .pointerInput(Unit) { detectTapGestures { onClose() } },
        )
        Column(
            Modifier
                .statusBarsPadding()
                .padding(top = 28.dp)
                .fillMaxWidth()
                .clip(shape)
                .background(colors.popover)
                .border(1.dp, colors.foreground.copy(alpha = 0.1f), shape)
                .holdsTaps()
                .imePadding(),
        ) {
            Box(Modifier.align(Alignment.CenterHorizontally).padding(top = 9.dp).size(width = 36.dp, height = 4.dp).clip(CircleShape).background(colors.foreground.copy(alpha = 0.18f)))
            Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 10.dp, top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                RunovaText(title, Modifier.weight(1f).semantics { heading() }, RunovaType.heading)
                IconButton(RunovaIcons.Close, "Close", ink = colors.mutedForeground, onClick = onClose)
            }
            Column(
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 20.dp)
                    .navigationBarsPadding(),
                verticalArrangement = Arrangement.spacedBy(5.dp),
                content = content,
            )
        }
    }
}

/** A whole page over the board, with a way back. */
@Composable
internal fun PanelPage(title: String, onBack: () -> Unit, trailing: (@Composable () -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
    val colors = RunovaTheme.colors
    Column(Modifier.fillMaxSize().background(colors.background)) {
        RunovaTopBar(title, onBack = onBack, trailing = trailing)
        Column(Modifier.weight(1f).imePadding(), content = content)
    }
}

/** Values to pick one of, side by side and wrapping. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ChoiceChips(choices: List<ChoiceView>, picked: String?, onPick: (String) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        choices.forEach { choice ->
            val on = choice.value == picked
            RunovaChip(
                choice.label,
                { onPick(choice.value) },
                Modifier.semantics { selected = on },
                tone = if (on) ChipTone.Primary else ChipTone.Soft,
            )
        }
    }
}

/** The colors a label, a list or a cover can have, with none among them when it may have none. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ColorDots(colors: List<ChoiceView>, picked: String?, onPick: (String?) -> Unit, none: String? = null) {
    val theme = RunovaTheme.colors
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (none != null) Dot(none, picked == null, theme.foreground.copy(alpha = 0.08f), theme.mutedForeground, RunovaIcons.Close) { onPick(null) }
        colors.forEach { choice ->
            val paint = paintOf(choice.value)
            Dot(choice.label, choice.value == picked, paint.solid, paint.ink, RunovaIcons.Check) { onPick(choice.value) }
        }
    }
}

@Composable
private fun Dot(label: String, on: Boolean, fill: Color, ink: Color, icon: String, onClick: () -> Unit) {
    val colors = RunovaTheme.colors
    Box(
        Modifier
            .size(40.dp)
            .clip(CircleShape)
            .border(2.dp, if (on) colors.foreground else Color.Transparent, CircleShape)
            .padding(4.dp)
            .clip(CircleShape)
            .background(fill)
            .clickable(role = Role.RadioButton, onClick = onClick)
            .semantics {
                contentDescription = label
                selected = on
            },
        contentAlignment = Alignment.Center,
    ) { if (on || icon == RunovaIcons.Close) RunovaIcon(icon, size = 13.dp, color = ink) }
}

/** The backgrounds a board can have, as small boards. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun BackgroundTiles(backgrounds: List<ChoiceView>, picked: String, onPick: (String) -> Unit) {
    val colors = RunovaTheme.colors
    val shape = RoundedCornerShape(10.dp)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        backgrounds.chunked(4).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                row.forEach { each ->
                    val on = each.value == picked
                    Box(
                        Modifier
                            .weight(1f)
                            .aspectRatio(1.5f)
                            .border(2.dp, if (on) colors.primary else Color.Transparent, RoundedCornerShape(12.dp))
                            .padding(3.dp)
                            .clip(shape)
                            .boardBackground(each.value)
                            .clickable(role = Role.RadioButton) { onPick(each.value) }
                            .semantics {
                                contentDescription = each.label
                                selected = on
                            },
                        contentAlignment = Alignment.Center,
                    ) { if (on) RunovaIcon(RunovaIcons.Check, size = 14.dp, color = Color.White) }
                }
                repeat(4 - row.size) { Box(Modifier.weight(1f)) }
            }
        }
    }
}

// ---- Dates

/** A month to pick a day from. `value` and what comes back are like "2026-12-24". */
@Composable
internal fun DayPicker(value: String, onPick: (String) -> Unit, today: LocalDate = LocalDate.now()) {
    val colors = RunovaTheme.colors
    val picked = remember(value) { runCatching { LocalDate.parse(value) }.getOrNull() }
    var month by remember { mutableStateOf(YearMonth.from(picked ?: today)) }
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            RunovaText(
                "${month.month.getDisplayName(TextStyle.FULL, Locale.ENGLISH)} ${month.year}",
                Modifier.weight(1f).padding(start = 4.dp),
                RunovaType.labelStrong,
            )
            IconButton(RunovaIcons.Back, "Month before") { month = month.minusMonths(1) }
            IconButton(RunovaIcons.Forward, "Month after") { month = month.plusMonths(1) }
        }
        Row {
            for (name in listOf("M", "T", "W", "T", "F", "S", "S")) {
                RunovaText(name, Modifier.weight(1f), RunovaType.caption, colors.mutedForeground, align = TextAlign.Center)
            }
        }
        val first = month.atDay(1)
        val start = first.minusDays((first.dayOfWeek.value - 1).toLong())
        val weeks = (first.dayOfWeek.value - 1 + month.lengthOfMonth() + 6) / 7
        for (week in 0 until weeks) {
            Row {
                for (at in 0..6) {
                    val day = start.plusDays((week * 7 + at).toLong())
                    val inMonth = YearMonth.from(day) == month
                    val on = day == picked
                    Box(
                        Modifier
                            .weight(1f)
                            .aspectRatio(1.15f)
                            .padding(1.dp)
                            .clip(CircleShape)
                            .background(if (on) colors.primary else Color.Transparent)
                            .border(1.dp, if (day == today && !on) colors.primary else Color.Transparent, CircleShape)
                            .clickable(enabled = inMonth, role = Role.Button) { onPick(day.toString()) }
                            .semantics { selected = on },
                        contentAlignment = Alignment.Center,
                    ) {
                        RunovaText(
                            day.dayOfMonth.toString(),
                            style = RunovaType.label,
                            color = when {
                                on -> colors.primaryForeground
                                inMonth -> colors.foreground
                                else -> colors.mutedForeground.copy(alpha = 0.35f)
                            },
                        )
                    }
                }
            }
        }
    }
}

private val Times = listOf("09:00", "12:00", "15:00", "17:00", "20:00")

/** A time like "17:00": five to tap, and a little up and down from there. */
@Composable
internal fun TimePicker(value: String, onPick: (String) -> Unit) {
    val (hour, minute) = value.split(':').mapNotNull { it.toIntOrNull() }.takeIf { it.size == 2 } ?: listOf(17, 0)
    fun at(minutes: Int) {
        val wrapped = minutes.mod(24 * 60)
        onPick("%02d:%02d".format(Locale.ROOT, wrapped / 60, wrapped % 60))
    }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            IconButton(RunovaIcons.Minus, "An hour earlier") { at((hour - 1) * 60 + minute) }
            RunovaText("%02d".format(Locale.ROOT, hour), style = RunovaType.heading)
            IconButton(RunovaIcons.Add, "An hour later") { at((hour + 1) * 60 + minute) }
            RunovaText(":", style = RunovaType.heading)
            IconButton(RunovaIcons.Minus, "Five minutes earlier") { at(hour * 60 + minute - 5) }
            RunovaText("%02d".format(Locale.ROOT, minute), style = RunovaType.heading)
            IconButton(RunovaIcons.Add, "Five minutes later") { at(hour * 60 + minute + 5) }
        }
        ChoiceChips(Times.map { ChoiceView(it, it, null, "") }, value, onPick)
    }
}

// ---- Text

/** Markdown as the core cut it up. Links open in the browser. */
@Composable
internal fun RichText(blocks: List<TextBlock>, modifier: Modifier = Modifier) {
    val colors = RunovaTheme.colors
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (block in blocks) {
            when (block.kind) {
                TextBlockKind.RULE -> Box(Modifier.fillMaxWidth().padding(vertical = 4.dp).heightIn(min = 1.dp, max = 1.dp).background(colors.foreground.copy(alpha = 0.12f)))
                TextBlockKind.CODE -> Box(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(colors.foreground.copy(alpha = 0.06f)).padding(12.dp),
                ) { Spans(block, RunovaType.small.copy(fontFamily = MonoFamily)) }
                TextBlockKind.QUOTE -> Row(Modifier.drawBehind {
                    drawRect(colors.foreground.copy(alpha = 0.2f), size = size.copy(width = 3.dp.toPx()))
                }.padding(start = 12.dp)) { Spans(block, RunovaType.body, colors.mutedForeground) }
                TextBlockKind.LIST_ITEM -> Row(
                    Modifier.padding(start = ((block.depth.toInt() - 1) * 16).dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    RunovaText(block.marker.orEmpty(), style = RunovaType.body, color = colors.mutedForeground)
                    Spans(block, RunovaType.body)
                }
                TextBlockKind.HEADING -> Spans(block, if (block.depth <= 2u) RunovaType.heading else RunovaType.title)
                TextBlockKind.PARAGRAPH -> Spans(block, RunovaType.body)
            }
        }
    }
}

@Composable
private fun Spans(block: TextBlock, style: androidx.compose.ui.text.TextStyle, color: Color = RunovaTheme.colors.foreground) {
    val colors = RunovaTheme.colors
    val links = LocalUriHandler.current
    val text = buildAnnotatedString {
        for (span in block.spans) {
            val look = SpanStyle(
                fontWeight = if (span.bold) FontWeight.SemiBold else null,
                fontStyle = if (span.italic) FontStyle.Italic else null,
                textDecoration = if (span.strike) TextDecoration.LineThrough else null,
                fontFamily = if (span.code) MonoFamily else null,
                background = if (span.code) colors.foreground.copy(alpha = 0.08f) else Color.Unspecified,
            )
            val link = span.link
            if (link == null) {
                withStyle(look) { append(span.text) }
            } else {
                val shown = TextLinkStyles(look.copy(color = colors.primary, fontWeight = FontWeight.Medium))
                // A link with nothing to open it stays text, and never stops the app.
                withLink(LinkAnnotation.Url(link, shown) { runCatching { links.openUri(link) } }) { append(span.text) }
            }
        }
    }
    BasicText(text, style = style.copy(color = color))
}

/** Save and leave, under a field. */
@Composable
internal fun SaveRow(save: String, enabled: Boolean, onSave: () -> Unit, onCancel: () -> Unit) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        RunovaButton(save, onSave, enabled = enabled)
        RunovaButton("Cancel", onCancel, kind = ButtonKind.Ghost)
    }
}

/** One line about a thing that is not there, inside a panel. */
@Composable
internal fun Quiet(text: String, modifier: Modifier = Modifier) {
    RunovaText(text, modifier.padding(vertical = 8.dp, horizontal = 4.dp), RunovaType.small, RunovaTheme.colors.mutedForeground)
}

/** What went wrong, over the bottom of a screen. */
@Composable
internal fun ProblemBar(text: String, modifier: Modifier = Modifier) {
    val colors = RunovaTheme.colors
    val shape = RoundedCornerShape(14.dp)
    Row(
        modifier
            .fillMaxWidth()
            .clip(shape)
            .background(colors.popover)
            .background(colors.destructive.copy(alpha = 0.12f))
            .border(1.dp, colors.destructive.copy(alpha = 0.35f), shape)
            .padding(horizontal = 14.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        RunovaIcon(RunovaIcons.Warning, size = 15.dp, color = colors.severityCritical)
        RunovaText(text, Modifier.weight(1f), RunovaType.small, colors.foreground)
    }
}

