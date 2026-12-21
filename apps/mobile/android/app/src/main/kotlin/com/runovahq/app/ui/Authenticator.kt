package com.runovahq.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.animation.core.withInfiniteAnimationFrameMillis
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.runovahq.app.design.BadgeTone
import com.runovahq.app.design.ButtonKind
import com.runovahq.app.design.ChipTone
import com.runovahq.app.design.MonoFamily
import com.runovahq.app.design.RunovaBadge
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaCard
import com.runovahq.app.design.RunovaChip
import com.runovahq.app.design.RunovaHeroIcon
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIconButton
import com.runovahq.app.design.RunovaIconTile
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaScreen
import com.runovahq.app.design.RunovaSegmented
import com.runovahq.app.design.RunovaSheet
import com.runovahq.app.design.RunovaSkeleton
import com.runovahq.app.design.RunovaSnackbar
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTextField
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaToggle
import com.runovahq.app.design.RunovaType
import com.runovahq.app.design.avatarInk
import com.runovahq.app.design.runovaGlass
import kotlinx.coroutines.delay
import uniffi.runova_ffi.AddCodesView
import uniffi.runova_ffi.AppView
import uniffi.runova_ffi.CodeConflictView
import uniffi.runova_ffi.CodeDetailView
import uniffi.runova_ffi.CodeGroupState
import uniffi.runova_ffi.CodeGroupView
import uniffi.runova_ffi.CodeRowView
import uniffi.runova_ffi.CodesIntent
import uniffi.runova_ffi.CodesScreen
import uniffi.runova_ffi.RevealedCodeKeyView
import uniffi.runova_ffi.SetUpCodesView
import uniffi.runova_ffi.UnlockCodesView

/**
 * The Codes page (E184): one-time codes kept on the phone and synced end to end with the account's
 * other devices and its teams. The core sends codes only; a key reaches this page only after the
 * phone's own check, in `revealed`, and the activity keeps the page out of screenshots.
 */
data class CodesIntents(
    val act: (CodesIntent) -> Unit = {},
    /** Puts a code on the clipboard, marked sensitive, and clears it after a minute. */
    val copy: (CodeRowView) -> Unit = {},
    /** Opens the photo picker and reads a QR code from the picture. */
    val pickPicture: () -> Unit = {},
)

/** The time codes are drawn at. Tests hold it still, so their pictures are always the same. */
val LocalCodeClock = compositionLocalOf<(() -> Long)?> { null }

/** The last seconds of a code, when its ring turns red and the next code shows. */
private const val ENDING = 5
/** When the ring turns amber. */
private const val SOON = 10

/** "123 456", "123 4567", "1234 5678": the way people read a code out. */
internal fun spacedCode(code: String): String = when (code.length) {
    6, 7 -> code.substring(0, 3) + " " + code.substring(3)
    8 -> code.substring(0, 4) + " " + code.substring(4)
    else -> code
}

/** A code read out a digit at a time, as a screen reader should say it. */
private fun digitByDigit(code: String) = code.toList().joinToString(" ")

private fun plural(count: Int, one: String, many: String = "${one}s") = if (count == 1) "1 $one" else "$count $many"

/** Now, from every frame while there is motion, else once a second. */
@Composable
private fun rememberNow(): State<Long> {
    val fixed = LocalCodeClock.current
    val now = remember { mutableLongStateOf(fixed?.invoke() ?: System.currentTimeMillis()) }
    val smooth = motionOn()
    if (fixed == null) {
        LaunchedEffect(smooth) {
            while (true) {
                if (smooth) {
                    // An infinite animation, so a test of a page without a held clock is not kept busy.
                    withInfiniteAnimationFrameMillis {}
                } else {
                    delay(1000 - System.currentTimeMillis() % 1000)
                }
                now.longValue = System.currentTimeMillis()
            }
        }
    }
    return now
}

@Composable
fun CodesTab(view: AppView, intents: CodesIntents, withTitle: Boolean = true) {
    val screen = view.codes
    var choosing by rememberSaveable { mutableStateOf(false) }
    var typing by rememberSaveable { mutableStateOf(false) }
    var scanning by rememberSaveable { mutableStateOf(false) }
    val now = rememberNow()
    // A typed key stays on its sheet until the core takes it, so a mistake can be put right.
    LaunchedEffect(screen.adding != null) { if (screen.adding != null) typing = false }

    if (scanning) {
        QrScanScreen(
            onCode = {
                scanning = false
                intents.act(CodesIntent.Read(it))
            },
            onCancel = { scanning = false },
            title = "Scan a sign-in code",
            hint = "Point the camera at the QR code a site shows when you turn on two-step sign-in, or at Google Authenticator's export.",
            refusedHint = "Runova needs the camera to read the code. Allow it in the phone's settings, or type the key.",
        )
        return
    }
    val ways = AddWays(
        scan = {
            choosing = false
            scanning = true
        },
        picture = {
            choosing = false
            intents.pickPicture()
        },
        type = {
            choosing = false
            typing = true
        },
    )
    Box(Modifier.fillMaxSize()) {
        val add: @Composable () -> Unit = {
            RunovaIconButton(RunovaIcons.Add, "Add a code", { choosing = true }, tint = RunovaTheme.colors.primary)
        }
        if (withTitle) {
            RunovaScreen("Vault", trailing = add) { CodesBody(screen, now, intents, ways, null) }
        } else {
            // Under a computer's own bar, the add button sits on the sync line.
            CodesBody(screen, now, intents, ways, add)
        }
        if (choosing) {
            RunovaSheet("Add a code", { choosing = false }) { AddWayRows(ways) }
        }
        if (typing) TypeKeySheet(intents) { typing = false }
        screen.adding?.let { AddingSheet(it, intents) }
        screen.detail?.let { DetailSheet(it, intents) }
        screen.revealed?.let { KeySheet(it, intents) }
        screen.confirmDelete?.let { ref ->
            val detail = screen.detail?.takeIf { it.id == ref.id && it.scopeId == ref.scopeId }
            val issuer = detail?.issuer
                ?: screen.groups.flatMap { it.rows }.firstOrNull { it.id == ref.id }?.issuer
                ?: "this code"
            ConfirmDeleteCode(issuer, detail?.hasPassword == true) { intents.act(CodesIntent.DeleteAnswer(it)) }
        }
        screen.unlock?.let { UnlockSheet(it, intents) }
        screen.setUp?.let { SetUpSheet(it, intents) }
        CodesSnackbar(screen, Modifier.align(Alignment.BottomCenter))
    }
}

private class AddWays(val scan: () -> Unit, val picture: () -> Unit, val type: () -> Unit)

@Composable
private fun CodesBody(
    screen: CodesScreen,
    now: State<Long>,
    intents: CodesIntents,
    ways: AddWays,
    add: (@Composable () -> Unit)?,
) {
    val rows = screen.groups.sumOf { it.rows.size }
    var search by remember { mutableStateOf(screen.search) }
    val nothingYet = search.isEmpty() && rows == 0 && screen.groups.all { it.state == CodeGroupState.OPEN }
    val headers = screen.groups.size > 1
    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 6.dp, bottom = 96.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (screen.syncLine.isNotEmpty() || add != null) {
            item(key = "sync") {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.weight(1f)) {
                        if (screen.syncLine.isNotEmpty()) SyncLine(screen) { intents.act(CodesIntent.Sync) }
                    }
                    add?.invoke()
                }
            }
        }
        if (rows >= 3 || search.isNotEmpty()) {
            item(key = "search") {
                RunovaTextField(
                    search,
                    {
                        search = it
                        intents.act(CodesIntent.Search(it))
                    },
                    "Search codes",
                    icon = RunovaIcons.Search,
                )
            }
        }
        screen.clockWarning?.let { warning -> item(key = "clock") { ClockWarning(warning) } }
        items(screen.conflicts, key = { "conflict/${it.scopeId}/${it.id}" }) { ConflictCard(it, intents) }
        when {
            screen.loading -> items(3) { RunovaSkeleton(Modifier.fillMaxWidth().height(96.dp)) }
            nothingYet -> item(key = "empty") { NothingYet(ways) }
            else -> {
                if (search.isNotEmpty() && rows == 0) {
                    item(key = "nomatch") {
                        RunovaText(
                            "No codes match \"$search\".",
                            Modifier.fillMaxWidth().padding(vertical = 24.dp),
                            color = RunovaTheme.colors.mutedForeground,
                            align = TextAlign.Center,
                        )
                    }
                }
                for (group in screen.groups) {
                    if (headers) item(key = "head/${group.scopeId}") { GroupHeader(group) }
                    when (group.state) {
                        CodeGroupState.NEEDS_KEY -> item(key = "locked/${group.scopeId}") {
                            LockedCard(group) { intents.act(CodesIntent.AskUnlock(group.scopeId)) }
                        }
                        CodeGroupState.NO_KEY_YET -> item(key = "setup/${group.scopeId}") {
                            SetUpCard { intents.act(CodesIntent.AskSetUp) }
                        }
                        CodeGroupState.OPEN -> items(group.rows, key = { "code/${it.scopeId}/${it.id}" }) { row ->
                            CodeCard(row, now, intents)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SyncLine(screen: CodesScreen, onSync: () -> Unit) {
    val colors = RunovaTheme.colors
    val dot = when {
        screen.offline -> colors.warning
        screen.syncLine.startsWith("Synced") -> colors.primary
        else -> colors.mutedForeground
    }
    Row(
        Modifier
            .clip(CircleShape)
            .clickable(role = Role.Button, onClick = onSync)
            .semantics { contentDescription = "${screen.syncLine} Sync now." }
            .padding(horizontal = 4.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(Modifier.size(7.dp).clip(CircleShape).background(dot))
        RunovaText(screen.syncLine, style = RunovaType.small, color = colors.mutedForeground, maxLines = 1)
    }
}

@Composable
private fun ClockWarning(text: String) {
    val colors = RunovaTheme.colors
    val shape = RoundedCornerShape(14.dp)
    Row(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(colors.warning.copy(alpha = 0.12f))
            .border(1.dp, colors.warning.copy(alpha = 0.3f), shape)
            .padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RunovaIcon(RunovaIcons.Clock, size = 15.dp, color = colors.warning)
        RunovaText(text, Modifier.weight(1f), RunovaType.small)
    }
}

@Composable
private fun ConflictCard(conflict: CodeConflictView, intents: CodesIntents) {
    val colors = RunovaTheme.colors
    RunovaCard(Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            RunovaText(
                if (conflict.theirsDeleted) {
                    "${conflict.issuer} was deleted on another device"
                } else {
                    "${conflict.issuer} changed here and on another device"
                },
                style = RunovaType.labelStrong,
            )
            RunovaText(
                if (conflict.readable) {
                    "Pick the copy to keep. The other one goes from every device."
                } else {
                    "The other copy was sealed with a key this phone doesn't hold yet."
                },
                style = RunovaType.small,
                color = colors.mutedForeground,
            )
            Row(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                RunovaButton(
                    "Keep mine",
                    { intents.act(CodesIntent.KeepMine(conflict.scopeId, conflict.id)) },
                    Modifier.weight(1f),
                    kind = ButtonKind.Soft,
                )
                RunovaButton(
                    if (conflict.theirsDeleted) "Delete it" else "Take theirs",
                    { intents.act(CodesIntent.TakeTheirs(conflict.scopeId, conflict.id)) },
                    Modifier.weight(1f),
                    kind = if (conflict.theirsDeleted) ButtonKind.Danger else ButtonKind.Primary,
                    enabled = conflict.readable || conflict.theirsDeleted,
                )
            }
        }
    }
}

@Composable
private fun GroupHeader(group: CodeGroupView) {
    val colors = RunovaTheme.colors
    Row(
        Modifier.fillMaxWidth().padding(top = 8.dp, start = 2.dp).semantics(mergeDescendants = true) { heading() },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        RunovaIcon(if (group.team) RunovaIcons.Team else RunovaIcons.Account, size = 12.dp, color = colors.mutedForeground)
        RunovaText(group.name, style = RunovaType.labelStrong, color = colors.mutedForeground, maxLines = 1)
        if (!group.canWrite) RunovaBadge("View only")
    }
}

/** The tint of a code's tile, from the eight the core picks among by the issuer's name. */
@Composable
private fun codeTint(tint: UInt): Color {
    val colors = RunovaTheme.colors
    return when ((tint % 8u).toInt()) {
        0 -> colors.primary
        1 -> colors.severityInfo
        2 -> colors.severityMedium
        3 -> colors.severityLow
        4 -> colors.severityHigh
        5 -> colors.avatarInk(5)
        6 -> colors.warning
        else -> colors.avatarInk(4)
    }
}

@Composable
private fun CodeTile(initial: String, tint: UInt, size: androidx.compose.ui.unit.Dp = 44.dp) {
    val ink = codeTint(tint)
    val shape = RoundedCornerShape(size * 0.3f)
    Box(
        Modifier
            .size(size)
            .clip(shape)
            .background(ink.copy(alpha = 0.15f))
            .border(1.dp, ink.copy(alpha = 0.28f), shape),
        contentAlignment = Alignment.Center,
    ) {
        RunovaText(initial, style = RunovaType.heading.copy(fontSize = (size.value * 0.42f).sp, fontWeight = FontWeight.Bold), color = ink)
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun CodeCard(row: CodeRowView, now: State<Long>, intents: CodesIntents) {
    val colors = RunovaTheme.colors
    val haptics = LocalHapticFeedback.current
    val motion = motionOn()
    var copied by remember { mutableStateOf(false) }
    LaunchedEffect(copied) {
        if (copied) {
            delay(1600)
            copied = false
        }
    }
    val until = row.validUntilMs
    val left by remember(until) {
        derivedStateOf { if (until == null) 0 else ((until - now.value + 999) / 1000).coerceAtLeast(0).toInt() }
    }
    val ending = until != null && left <= ENDING
    val shape = RoundedCornerShape(20.dp)
    val open = { intents.act(CodesIntent.Open(row.scopeId, row.id)) }
    Row(
        Modifier
            .fillMaxWidth()
            .runovaGlass(shape)
            .combinedClickable(
                onClickLabel = if (row.broken) null else "Copy the code",
                onLongClickLabel = "More about ${row.issuer}",
                onLongClick = open,
                onClick = {
                    if (!row.broken && row.code.isNotEmpty()) {
                        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                        intents.copy(row)
                        intents.act(CodesIntent.Copied(row.scopeId, row.id))
                        copied = true
                    }
                },
            )
            .padding(start = 14.dp, end = 6.dp, top = 12.dp, bottom = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        CodeTile(row.initial, row.tint)
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                if (row.favorite) RunovaIcon(RunovaIcons.Star, size = 11.dp, color = colors.warning, label = "Favorite")
                RunovaText(row.issuer, style = RunovaType.labelStrong, maxLines = 1)
            }
            if (row.account.isNotEmpty()) {
                RunovaText(row.account, style = RunovaType.small, color = colors.mutedForeground, maxLines = 1)
            }
            Spacer(Modifier.height(4.dp))
            if (row.broken || row.code.isEmpty()) {
                RunovaText("This key can't be read.", style = RunovaType.small, color = colors.destructive)
            } else {
                val said = if (until == null) {
                    "${row.issuer} code ${digitByDigit(row.code)}"
                } else {
                    "${row.issuer} code ${digitByDigit(row.code)}, ${plural(left, "second")} left"
                }
                val shown = if (copied) "" else row.code
                AnimatedContent(
                    shown,
                    transitionSpec = {
                        if (motion) fadeIn() togetherWith fadeOut() else fadeIn(snap()) togetherWith fadeOut(snap())
                    },
                    label = "code",
                ) { code ->
                    if (code.isEmpty()) {
                        Row(
                            Modifier.height(36.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            RunovaIcon(RunovaIcons.Check, size = 16.dp, color = colors.primary)
                            RunovaText("Copied", style = RunovaType.title, color = colors.primary)
                        }
                    } else {
                        RunovaText(
                            spacedCode(code),
                            Modifier.semantics { contentDescription = said },
                            style = RunovaType.mono.copy(
                                fontSize = 30.sp,
                                lineHeight = 36.sp,
                                fontWeight = FontWeight.SemiBold,
                                letterSpacing = 1.5.sp,
                            ),
                            color = if (ending) colors.destructive else colors.foreground,
                            maxLines = 1,
                        )
                    }
                }
                val next = row.nextCode
                AnimatedVisibility(ending && next != null && !copied, enter = fadeIn(), exit = fadeOut()) {
                    RunovaText(
                        "Next ${spacedCode(next.orEmpty())}",
                        style = RunovaType.small.copy(fontFamily = MonoFamily),
                        color = colors.mutedForeground,
                    )
                }
            }
        }
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            RunovaIconButton(RunovaIcons.More, "More about ${row.issuer}", open)
            when {
                row.broken -> Unit
                row.hotp -> RunovaIconButton(
                    RunovaIcons.Refresh,
                    "Next code for ${row.issuer}",
                    { intents.act(CodesIntent.Next(row.scopeId, row.id)) },
                    tint = colors.primary,
                )
                until != null -> CountdownRing(until, row.period.toInt(), left, now)
            }
        }
    }
}

private fun snap() = androidx.compose.animation.core.snap<Float>()

/** The time a code has left, as a ring that empties and turns amber, then red. */
@Composable
private fun CountdownRing(until: Long, period: Int, left: Int, now: State<Long>) {
    val colors = RunovaTheme.colors
    val tone = when {
        left <= ENDING -> colors.destructive
        left <= SOON -> colors.warning
        else -> colors.primary
    }
    val track = colors.foreground.copy(alpha = 0.08f)
    val whole = period.coerceAtLeast(1) * 1000f
    Box(
        Modifier.size(40.dp).padding(4.dp).semantics { contentDescription = "${plural(left, "second")} left" },
        contentAlignment = Alignment.Center,
    ) {
        Canvas(Modifier.fillMaxSize()) {
            // Read here, so a frame redraws the ring and recomposes nothing.
            val remaining = ((until - now.value).coerceIn(0L, whole.toLong()) / whole)
            val width = 3.dp.toPx()
            val inset = width / 2
            val arc = Size(size.width - width, size.height - width)
            drawArc(track, 0f, 360f, false, Offset(inset, inset), arc, style = Stroke(width))
            drawArc(tone, -90f, -360f * remaining, false, Offset(inset, inset), arc, style = Stroke(width, cap = StrokeCap.Round))
        }
        RunovaText("$left", style = RunovaType.caption.copy(fontFamily = MonoFamily, fontSize = 10.sp), color = tone)
    }
}

@Composable
private fun LockedCard(group: CodeGroupView, onUnlock: () -> Unit) {
    val colors = RunovaTheme.colors
    val count = group.waiting.toInt()
    val codes = if (count == 0) "your codes" else plural(count, "code")
    RunovaCard(Modifier.fillMaxWidth()) { Column {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            RunovaIconTile(RunovaIcons.Lock, BadgeTone.Warning)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                RunovaText(
                    if (group.team) "${group.name}'s codes are locked" else "Your codes are locked on this phone",
                    style = RunovaType.labelStrong,
                )
                RunovaText(
                    if (group.team) {
                        "Type the team's passphrase once to bring $codes to this phone."
                    } else {
                        "Type your passphrase once to bring $codes to this phone."
                    },
                    style = RunovaType.small,
                    color = colors.mutedForeground,
                )
            }
        }
        Spacer(Modifier.height(12.dp))
        RunovaButton(
            "Unlock",
            onUnlock,
            Modifier.fillMaxWidth().semantics { contentDescription = "Unlock ${group.name}" },
            icon = RunovaIcons.Unlock,
        )
    } }
}

@Composable
private fun SetUpCard(onSetUp: () -> Unit) {
    val colors = RunovaTheme.colors
    Column(
        Modifier.fillMaxWidth().padding(top = 24.dp, start = 8.dp, end = 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        RunovaHeroIcon(RunovaIcons.Shield)
        RunovaText("Keep your codes end to end encrypted", style = RunovaType.heading, align = TextAlign.Center)
        RunovaText(
            "Codes are sealed on this phone before they sync, so only your devices can read them. Choose a passphrase to start.",
            color = colors.mutedForeground,
            align = TextAlign.Center,
        )
        RunovaButton("Set up encryption", onSetUp, Modifier.fillMaxWidth().padding(top = 6.dp), icon = RunovaIcons.Shield)
    }
}

@Composable
private fun NothingYet(ways: AddWays) {
    val colors = RunovaTheme.colors
    Column(
        Modifier.fillMaxWidth().padding(top = 20.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        RunovaHeroIcon(RunovaIcons.Key)
        Spacer(Modifier.height(4.dp))
        RunovaText("Add your first code", style = RunovaType.heading)
        RunovaText(
            "Codes you add here reach your other devices, end to end encrypted, and work with no network.",
            color = colors.mutedForeground,
            align = TextAlign.Center,
        )
        Spacer(Modifier.height(8.dp))
        AddWayRows(ways)
    }
}

@Composable
private fun AddWayRows(ways: AddWays) {
    val colors = RunovaTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        AddWay(RunovaIcons.QrCode, "Scan a QR code", "The code a site shows when you turn on two-step sign-in", ways.scan)
        AddWay(RunovaIcons.Image, "From a picture", "A screenshot of the code", ways.picture)
        AddWay(RunovaIcons.Keyboard, "Type the key", "The letters a site gives in place of the code", ways.type)
        RunovaText(
            "Moving from Google Authenticator? Export your codes there and scan the code it shows.",
            Modifier.fillMaxWidth().padding(top = 6.dp, start = 4.dp, end = 4.dp),
            style = RunovaType.small,
            color = colors.mutedForeground,
            align = TextAlign.Center,
        )
    }
}

@Composable
private fun AddWay(icon: String, title: String, detail: String, onClick: () -> Unit) {
    val colors = RunovaTheme.colors
    val shape = RoundedCornerShape(16.dp)
    Row(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(colors.foreground.copy(alpha = 0.04f))
            .border(1.dp, colors.foreground.copy(alpha = 0.07f), shape)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        RunovaIconTile(icon)
        Column(Modifier.weight(1f)) {
            RunovaText(title, style = RunovaType.labelStrong)
            RunovaText(detail, style = RunovaType.small, color = colors.mutedForeground)
        }
        RunovaIcon(RunovaIcons.Forward, size = 12.dp, color = colors.mutedForeground)
    }
}

private val DIGITS = listOf(6u, 7u, 8u)
private val PERIODS = listOf(30u, 60u)
private val ALGORITHMS = listOf("SHA1" to "SHA-1", "SHA256" to "SHA-256", "SHA512" to "SHA-512")

@Composable
private fun TypeKeySheet(intents: CodesIntents, onClose: () -> Unit) {
    var issuer by remember { mutableStateOf("") }
    var account by remember { mutableStateOf("") }
    var key by remember { mutableStateOf("") }
    var advanced by remember { mutableStateOf(false) }
    var counter by remember { mutableStateOf(false) }
    var digits by remember { mutableStateOf(0) }
    var period by remember { mutableStateOf(0) }
    var algorithm by remember { mutableStateOf(0) }
    val colors = RunovaTheme.colors
    RunovaSheet("Type the key", onClose) {
        Column(
            Modifier.verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            RunovaTextField(issuer, { issuer = it }, "Site or app", icon = RunovaIcons.Globe)
            RunovaTextField(account, { account = it }, "Account or email", icon = RunovaIcons.Account)
            RunovaTextField(key, { key = it }, "Key", icon = RunovaIcons.Key, secure = true)
            Row(
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .clickable(role = Role.Button) { advanced = !advanced }
                    .padding(vertical = 6.dp, horizontal = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                RunovaText("Advanced", style = RunovaType.label, color = colors.mutedForeground)
                RunovaIcon(if (advanced) RunovaIcons.Up else RunovaIcons.Down, size = 10.dp, color = colors.mutedForeground)
                Spacer(Modifier.weight(1f))
                if (!advanced) {
                    RunovaText("Time-based, 6 digits, 30 s", style = RunovaType.small, color = colors.mutedForeground)
                }
            }
            if (advanced) {
                RunovaSegmented(listOf("Time-based", "Counter-based"), if (counter) 1 else 0, { counter = it == 1 })
                RunovaSegmented(DIGITS.map { "$it digits" }, digits, { digits = it })
                if (!counter) RunovaSegmented(PERIODS.map { "$it s" }, period, { period = it })
                RunovaSegmented(ALGORITHMS.map { it.second }, algorithm, { algorithm = it })
                RunovaText(
                    "Change these only when the site says to. Most use the settings above.",
                    style = RunovaType.small,
                    color = colors.mutedForeground,
                )
            }
            RunovaButton(
                "Add",
                {
                    intents.act(
                        CodesIntent.Type(
                            issuer.trim(),
                            account.trim(),
                            key,
                            counter,
                            DIGITS[digits],
                            PERIODS[period],
                            ALGORITHMS[algorithm].first,
                        ),
                    )
                },
                Modifier.fillMaxWidth().padding(top = 4.dp),
                enabled = key.isNotBlank() && issuer.isNotBlank(),
                icon = RunovaIcons.Add,
            )
        }
    }
}

@Composable
private fun AddingSheet(adding: AddCodesView, intents: CodesIntents) {
    val colors = RunovaTheme.colors
    val count = adding.items.size
    val cancel = { intents.act(CodesIntent.CancelAdding) }
    RunovaSheet(if (count == 1) "Add this code" else "Add $count codes", cancel) {
        RunovaText(
            "Check that the code matches the site before you save.",
            style = RunovaType.small,
            color = colors.mutedForeground,
        )
        Column(
            Modifier.heightIn(max = 320.dp).verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            adding.items.forEachIndexed { index, item ->
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(16.dp))
                        .background(colors.foreground.copy(alpha = 0.04f))
                        .padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    CodeTile(item.issuer.take(1).uppercase().ifEmpty { "#" }, index.toUInt(), 38.dp)
                    Column(Modifier.weight(1f)) {
                        RunovaText(item.issuer.ifEmpty { "No name" }, style = RunovaType.labelStrong, maxLines = 1)
                        if (item.account.isNotEmpty()) {
                            RunovaText(item.account, style = RunovaType.small, color = colors.mutedForeground, maxLines = 1)
                        }
                    }
                    Column(horizontalAlignment = Alignment.End) {
                        RunovaText(
                            spacedCode(item.code),
                            style = RunovaType.mono.copy(fontSize = 18.sp, fontWeight = FontWeight.SemiBold),
                            maxLines = 1,
                        )
                        when {
                            item.duplicate -> RunovaBadge("Already saved")
                            item.hotp -> RunovaBadge("Counter")
                        }
                    }
                }
            }
        }
        if (adding.skipped > 0u) {
            val skipped = adding.skipped.toInt()
            RunovaText(
                "${plural(skipped, "code")} in the export can't be used here.",
                style = RunovaType.small,
                color = colors.warning,
            )
        }
        if (adding.targets.size > 1) {
            RunovaText("Save to", style = RunovaType.label, color = colors.mutedForeground)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                adding.targets.forEach { target ->
                    RunovaChip(
                        target.name,
                        { intents.act(CodesIntent.ChooseTarget(target.scopeId)) },
                        icon = if (target.team) RunovaIcons.Team else RunovaIcons.Account,
                        tone = if (adding.target == target.scopeId) ChipTone.Primary else ChipTone.Soft,
                    )
                }
            }
        }
        Row(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            RunovaButton("Cancel", cancel, Modifier.weight(1f), kind = ButtonKind.Soft)
            RunovaButton("Save", { intents.act(CodesIntent.SaveAdding) }, Modifier.weight(1f), icon = RunovaIcons.Check)
        }
    }
}

@Composable
private fun DetailSheet(detail: CodeDetailView, intents: CodesIntents) {
    val colors = RunovaTheme.colors
    var name by remember(detail.id, detail.issuer) { mutableStateOf(detail.issuer) }
    var account by remember(detail.id, detail.account) { mutableStateOf(detail.account) }
    val changed = name.trim() != detail.issuer || account.trim() != detail.account
    RunovaSheet(detail.issuer, { intents.act(CodesIntent.CloseDetail) }) {
        Column(
            Modifier.verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                RunovaText("In ${detail.place}", style = RunovaType.small, color = colors.mutedForeground)
                if (detail.hotp) RunovaBadge("Counter")
            }
            if (detail.canEdit) {
                RunovaTextField(name, { name = it }, "Name", icon = RunovaIcons.Tag, label = "Name")
                RunovaTextField(account, { account = it }, "Account", icon = RunovaIcons.Account, label = "Account")
                if (changed) {
                    RunovaButton(
                        "Save changes",
                        { intents.act(CodesIntent.Rename(detail.scopeId, detail.id, name.trim(), account.trim())) },
                        Modifier.fillMaxWidth(),
                        enabled = name.isNotBlank(),
                    )
                }
                Row(
                    Modifier.fillMaxWidth().padding(vertical = 2.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        RunovaText("Favorite", style = RunovaType.label)
                        RunovaText("Kept at the top of the list", style = RunovaType.small, color = colors.mutedForeground)
                    }
                    RunovaToggle(
                        detail.favorite,
                        { intents.act(CodesIntent.Favorite(detail.scopeId, detail.id, it)) },
                        "Favorite",
                    )
                }
                if (detail.moveTo.isNotEmpty()) {
                    RunovaText(
                        if (detail.place == "Mine") "Share" else "Move",
                        style = RunovaType.label,
                        color = colors.mutedForeground,
                    )
                    detail.moveTo.forEach { target ->
                        val label = when {
                            detail.place == "Mine" -> "Share with ${target.name}"
                            target.team -> "Move to ${target.name}"
                            else -> "Move back to ${target.name}"
                        }
                        RunovaButton(
                            label,
                            { intents.act(CodesIntent.Move(detail.scopeId, detail.id, target.scopeId)) },
                            Modifier.fillMaxWidth(),
                            kind = ButtonKind.Soft,
                            icon = if (target.team) RunovaIcons.Team else RunovaIcons.Account,
                        )
                    }
                }
            } else {
                RunovaText(
                    "You can see this team's codes but not change them.",
                    style = RunovaType.small,
                    color = colors.mutedForeground,
                )
            }
            RunovaButton(
                "Show the key",
                { intents.act(CodesIntent.Reveal(detail.scopeId, detail.id)) },
                Modifier.fillMaxWidth(),
                kind = ButtonKind.Soft,
                icon = RunovaIcons.Fingerprint,
            )
            if (detail.canEdit) {
                RunovaButton(
                    "Delete",
                    { intents.act(CodesIntent.Delete(detail.scopeId, detail.id)) },
                    Modifier.fillMaxWidth(),
                    kind = ButtonKind.Danger,
                    icon = RunovaIcons.Trash,
                )
            }
        }
    }
}

/** The key, after the phone's check, for typing or scanning into another app. It is never copied. */
@Composable
private fun KeySheet(revealed: RevealedCodeKeyView, intents: CodesIntents) {
    val colors = RunovaTheme.colors
    val hide = { intents.act(CodesIntent.HideKey) }
    RunovaSheet("${revealed.issuer} key", hide) {
        RunovaText(
            "Scan the code or type the key into another authenticator app. It hides itself in a minute.",
            style = RunovaType.small,
            color = colors.mutedForeground,
        )
        val image = remember(revealed.link) { qrImage(revealed.link) }
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
            Box(Modifier.clip(RoundedCornerShape(16.dp)).background(Color.White).padding(10.dp)) {
                Image(
                    image,
                    contentDescription = "QR code of the key",
                    modifier = Modifier.size(200.dp),
                    filterQuality = FilterQuality.None,
                )
            }
        }
        RunovaText(
            revealed.key,
            Modifier.fillMaxWidth(),
            style = RunovaType.mono.copy(fontSize = 17.sp, lineHeight = 24.sp, letterSpacing = 1.sp),
            align = TextAlign.Center,
        )
        RunovaButton("Hide the key", hide, Modifier.fillMaxWidth(), kind = ButtonKind.Soft, icon = RunovaIcons.Hide)
    }
}

@Composable
private fun ConfirmDeleteCode(issuer: String, withPassword: Boolean, answer: (Boolean) -> Unit) {
    val colors = RunovaTheme.colors
    BackHandler { answer(false) }
    Box(
        Modifier
            .fillMaxSize()
            .background(Color.Black.copy(alpha = 0.6f))
            .clickable(interactionSource = null, indication = null) { answer(false) },
        contentAlignment = Alignment.Center,
    ) {
        RunovaCard(Modifier.padding(24.dp).fillMaxWidth().clickable(interactionSource = null, indication = null) {}) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                RunovaText("Delete $issuer?", style = RunovaType.title)
                RunovaText(
                    buildString {
                        append("It goes from this phone and every device it syncs with.")
                        if (withPassword) append(" The password saved with it goes too.")
                        append(" Turn off two-step sign-in on the site first, or keep another way in.")
                    },
                    color = colors.mutedForeground,
                )
                Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    RunovaButton("Keep it", { answer(false) }, Modifier.weight(1f), kind = ButtonKind.Soft)
                    RunovaButton("Delete", { answer(true) }, Modifier.weight(1f), kind = ButtonKind.Danger)
                }
            }
        }
    }
}

@Composable
private fun UnlockSheet(unlock: UnlockCodesView, intents: CodesIntents) {
    val colors = RunovaTheme.colors
    var text by remember { mutableStateOf("") }
    val send = {
        intents.act(CodesIntent.Unlock(text))
        text = ""
    }
    RunovaSheet(if (unlock.team) "Unlock ${unlock.name}" else "Unlock your codes", { intents.act(CodesIntent.CancelUnlock) }) {
        RunovaText(
            if (unlock.team) {
                "Type ${unlock.name}'s passphrase or its recovery phrase. This phone keeps the key, so you do this once."
            } else {
                "Type your encryption passphrase or your recovery phrase. This phone keeps the key, so you do this once."
            },
            style = RunovaType.small,
            color = colors.mutedForeground,
        )
        RunovaTextField(
            text,
            { text = it },
            "Passphrase or recovery phrase",
            secure = true,
            icon = RunovaIcons.Key,
            onDone = { if (text.isNotEmpty() && !unlock.busy) send() },
        )
        unlock.error?.let { RunovaText(it, style = RunovaType.small, color = colors.destructive) }
        RunovaButton(
            if (unlock.busy) "Unlocking" else "Unlock",
            send,
            Modifier.fillMaxWidth(),
            enabled = text.isNotEmpty() && !unlock.busy,
            icon = RunovaIcons.Unlock,
        )
    }
}

@Composable
private fun SetUpSheet(setUp: SetUpCodesView, intents: CodesIntents) {
    val colors = RunovaTheme.colors
    if (setUp.phrase.isNotEmpty()) {
        val done = { intents.act(CodesIntent.SetUpDone) }
        RunovaSheet("Your recovery phrase", done) {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                RunovaText(
                    "Write these words down and keep them somewhere safe. They open your codes if you forget the passphrase, and they're also kept in Recovery phrases on this phone.",
                    style = RunovaType.small,
                    color = colors.mutedForeground,
                )
                WordGrid(setUp.phrase)
                RunovaButton("I wrote it down", done, Modifier.fillMaxWidth().padding(top = 4.dp), icon = RunovaIcons.Check)
            }
        }
        return
    }
    var passphrase by remember { mutableStateOf("") }
    var again by remember { mutableStateOf("") }
    RunovaSheet("Set up encryption", { intents.act(CodesIntent.CancelSetUp) }) {
        RunovaText(
            "Choose a passphrase for your codes. Your other devices open them with it, and the server never sees it.",
            style = RunovaType.small,
            color = colors.mutedForeground,
        )
        RunovaTextField(passphrase, { passphrase = it }, "Passphrase", secure = true, icon = RunovaIcons.Key)
        RunovaTextField(again, { again = it }, "Type it again", secure = true, icon = RunovaIcons.Key)
        RunovaText(
            setUp.error ?: "At least 12 characters. A few unrelated words work well.",
            style = RunovaType.small,
            color = if (setUp.error != null) colors.destructive else colors.mutedForeground,
        )
        RunovaButton(
            if (setUp.busy) "Setting up" else "Set up",
            {
                intents.act(CodesIntent.SetUp(passphrase, again))
                again = ""
            },
            Modifier.fillMaxWidth(),
            enabled = passphrase.isNotEmpty() && again.isNotEmpty() && !setUp.busy,
            icon = RunovaIcons.Shield,
        )
    }
}

/** What the core last said, at the foot of the page, until it goes quiet or is put away. */
@Composable
private fun CodesSnackbar(screen: CodesScreen, modifier: Modifier) {
    val said = screen.error ?: screen.notice ?: return
    var gone by remember(said) { mutableStateOf(false) }
    LaunchedEffect(said) {
        delay(if (screen.error != null) 6000 else 2500)
        gone = true
    }
    if (gone) return
    RunovaSnackbar(
        said,
        modifier.navigationBarsPadding().padding(horizontal = 16.dp, vertical = 12.dp).width(420.dp),
        onDismiss = { gone = true },
    )
}
