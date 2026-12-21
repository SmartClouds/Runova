package com.runovahq.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.slideInVertically
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.runovahq.app.design.ButtonKind
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaSkeleton
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import uniffi.runova_ffi.TrafficAnswerBand
import uniffi.runova_ffi.TrafficAttackDetailView
import uniffi.runova_ffi.TrafficAttackState
import uniffi.runova_ffi.TrafficRelatedView
import uniffi.runova_ffi.TrafficRequestView

/**
 * One attack in full (E126), as a sheet over the attacks list: who and where, a probe the server
 * answered called out first, the numbers, a strip with each kept request along its own time
 * coloured by the answer, how the server answered, the request log, the tools behind it and the
 * other attacks from the address. The core writes every word; this only draws.
 */
@Composable
internal fun AttackSheet(attack: TrafficAttackDetailView, intents: TrafficIntents) {
    val colors = RunovaTheme.colors
    BackHandler(onBack = intents.closeAttack)
    val shown = remember { MutableTransitionState(false).apply { targetState = true } }
    val shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp)
    BoxWithConstraints(
        Modifier
            .fillMaxSize()
            .background(Color.Black.copy(alpha = 0.55f))
            // A tap outside closes it; the Close button is the way in for TalkBack.
            .pointerInput(intents.closeAttack) { detectTapGestures { intents.closeAttack() } },
        contentAlignment = Alignment.BottomCenter,
    ) {
        val tallest = maxHeight * 0.92f
        AnimatedVisibility(shown, enter = slideInVertically { it / 3 } + fadeIn()) {
            Column(
                Modifier
                    .fillMaxWidth()
                    .heightIn(max = tallest)
                    .clip(shape)
                    .background(colors.card)
                    .border(1.dp, colors.border.copy(alpha = 0.7f), shape)
                    // Swallows taps without merging the sheet into one node for TalkBack.
                    .pointerInput(Unit) { detectTapGestures { } }
                    .navigationBarsPadding(),
            ) {
                Box(Modifier.fillMaxWidth().padding(top = 10.dp)) {
                    Box(
                        Modifier
                            .align(Alignment.Center)
                            .size(width = 36.dp, height = 4.dp)
                            .clip(CircleShape)
                            .background(colors.mutedForeground.copy(alpha = 0.35f)),
                    )
                }
                Column(
                    Modifier
                        .weight(1f, fill = false)
                        .verticalScroll(rememberScrollState())
                        .padding(start = 18.dp, end = 18.dp, top = 12.dp, bottom = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(18.dp),
                ) {
                    Header(attack, intents)
                    attack.warning?.let { Warning(it, attack.warningPaths) }
                    Tiles(attack)
                    attack.problem?.let { ErrorText(it) }
                    when {
                        attack.loading -> Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            RunovaSkeleton(Modifier.fillMaxWidth().height(56.dp))
                            RunovaSkeleton(Modifier.fillMaxWidth().height(12.dp))
                            RunovaSkeleton(Modifier.fillMaxWidth().height(120.dp))
                        }
                        attack.note != null -> {
                            Note(attack.note!!)
                            Tried(attack.tried)
                        }
                        else -> {
                            if (attack.strikes.isNotEmpty()) Strip(attack)
                            if (attack.answers.isNotEmpty()) Answers(attack)
                            if (attack.requests.isNotEmpty()) Requests(attack.requests)
                            if (attack.agents.isNotEmpty()) Agents(attack)
                        }
                    }
                    if (attack.related.isNotEmpty()) Others(attack.related, intents)
                }
                Box(Modifier.fillMaxWidth().height(1.dp).background(colors.foreground.copy(alpha = 0.07f)))
                Row(
                    Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 12.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    RunovaButton(
                        "Close",
                        intents.closeAttack,
                        Modifier.weight(1f).semantics { contentDescription = "Close attack" },
                        kind = ButtonKind.Soft,
                    )
                    if (attack.canBlock) {
                        RunovaButton(
                            "Block",
                            { intents.block(attack.id) },
                            Modifier.weight(1f).semantics { contentDescription = "Block ${attack.address}" },
                            kind = ButtonKind.Danger,
                            icon = RunovaIcons.Ban,
                        )
                    }
                }
            }
        }
    }
}

/** The kinds keep their own colours, as the desktop's chart does; every kind is also named. */
@Composable
internal fun kindColor(kind: String): Color {
    val c = RunovaTheme.colors
    return when (kind) {
        "scan" -> c.severityInfo
        "bruteForce" -> c.warning
        "flood" -> c.severityHigh
        "injection" -> c.destructive
        "shell" -> c.severityLow
        "trap" -> c.severityMedium
        "firewall" -> c.primary
        else -> c.mutedForeground
    }
}

@Composable
private fun bandColor(band: TrafficAnswerBand): Color {
    val c = RunovaTheme.colors
    return when (band) {
        TrafficAnswerBand.ANSWERED -> c.warning
        TrafficAnswerBand.REDIRECTED -> c.primary
        TrafficAnswerBand.REFUSED -> c.mutedForeground.copy(alpha = 0.55f)
        TrafficAnswerBand.FAILED -> c.destructive
        TrafficAnswerBand.OTHER -> c.foreground.copy(alpha = 0.25f)
    }
}

@Composable
private fun Header(attack: TrafficAttackDetailView, intents: TrafficIntents) {
    val colors = RunovaTheme.colors
    val tint = kindColor(attack.kind)
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(
                Modifier.size(44.dp).clip(RoundedCornerShape(14.dp)).background(tint.copy(alpha = 0.16f)),
                contentAlignment = Alignment.Center,
            ) {
                RunovaIcon(RunovaIcons.Shield, size = 20.dp, color = tint)
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                RunovaText(
                    attack.address,
                    Modifier.semantics { heading() },
                    RunovaType.mono.copy(fontSize = 17.sp, lineHeight = 22.sp, fontWeight = FontWeight.SemiBold),
                    maxLines = 1,
                )
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    attack.flag?.let { RunovaText(it, style = RunovaType.small) }
                    attack.country?.let { RunovaText(it, style = RunovaType.small, color = colors.mutedForeground) }
                }
            }
            StateChip(attack)
        }
        Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
            RunovaText(attack.headline, style = RunovaType.title)
            RunovaText(attack.explain, style = RunovaType.small, color = colors.mutedForeground)
        }
    }
}

@Composable
private fun StateChip(attack: TrafficAttackDetailView) {
    val colors = RunovaTheme.colors
    val (ink, fill) = when (attack.state) {
        TrafficAttackState.ACTIVE -> colors.destructive to colors.destructive.copy(alpha = 0.13f)
        TrafficAttackState.BLOCKED -> colors.mutedForeground to colors.foreground.copy(alpha = 0.07f)
        TrafficAttackState.QUIET -> colors.mutedForeground to colors.foreground.copy(alpha = 0.07f)
    }
    Row(
        Modifier.clip(CircleShape).background(fill).padding(horizontal = 9.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        when (attack.state) {
            TrafficAttackState.ACTIVE -> Box(Modifier.size(6.dp).clip(CircleShape).background(ink))
            TrafficAttackState.BLOCKED -> RunovaIcon(RunovaIcons.Ban, size = 11.dp, color = ink)
            TrafficAttackState.QUIET -> {}
        }
        RunovaText(attack.stateLabel, style = RunovaType.caption, color = ink, maxLines = 1)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Warning(text: String, paths: List<String>) {
    val colors = RunovaTheme.colors
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(colors.warning.copy(alpha = 0.10f))
            .border(1.dp, colors.warning.copy(alpha = 0.28f), RoundedCornerShape(14.dp))
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            RunovaIcon(RunovaIcons.Warning, size = 15.dp, color = colors.warning)
            RunovaText(text, style = RunovaType.small, color = colors.foreground)
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            paths.forEach {
                RunovaText(
                    it,
                    Modifier.clip(RoundedCornerShape(6.dp)).background(colors.warning.copy(alpha = 0.12f)).padding(horizontal = 7.dp, vertical = 3.dp),
                    RunovaType.mono.copy(fontSize = 11.5.sp),
                )
            }
        }
    }
}

@Composable
private fun Tiles(attack: TrafficAttackDetailView) {
    val colors = RunovaTheme.colors
    val shape = RoundedCornerShape(14.dp)
    Column(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(colors.foreground.copy(alpha = 0.035f))
            .border(1.dp, colors.foreground.copy(alpha = 0.06f), shape),
    ) {
        attack.tiles.chunked(2).forEachIndexed { row, pair ->
            if (row > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(colors.foreground.copy(alpha = 0.06f)))
            Row(Modifier.fillMaxWidth()) {
                pair.forEachIndexed { index, tile ->
                    if (index > 0) Box(Modifier.width(1.dp).height(52.dp).background(colors.foreground.copy(alpha = 0.06f)))
                    Column(Modifier.weight(1f).padding(horizontal = 14.dp, vertical = 9.dp)) {
                        RunovaText(tile.label, style = RunovaType.caption, color = colors.mutedForeground)
                        RunovaText(tile.value, style = RunovaType.labelStrong, maxLines = 1)
                    }
                }
            }
        }
    }
}

@Composable
private fun Section(title: String, content: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        RunovaText(
            title.uppercase(),
            Modifier.semantics { heading() },
            RunovaType.caption.copy(letterSpacing = 0.9.sp, fontWeight = FontWeight.SemiBold),
            RunovaTheme.colors.mutedForeground,
        )
        content()
    }
}

/** The signature: each kept request as a strike along its own time, the answered ones taller. */
@Composable
private fun Strip(attack: TrafficAttackDetailView) {
    val colors = RunovaTheme.colors
    val strikes = attack.strikes.map { it.at to bandColor(it.band) to (it.band == TrafficAnswerBand.ANSWERED) }
    val track = colors.foreground.copy(alpha = 0.04f)
    val line = colors.foreground.copy(alpha = 0.10f)
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Canvas(
            Modifier
                .fillMaxWidth()
                .height(52.dp)
                .clearAndSetSemantics {
                    contentDescription = "${attack.strikes.size} requests from ${attack.stripFrom} to ${attack.stripTo}"
                },
        ) {
            val inset = 12.dp.toPx()
            val base = size.height - 9.dp.toPx()
            val bar = 3.dp.toPx()
            drawRoundRect(track, cornerRadius = CornerRadius(10.dp.toPx()))
            drawRect(line, Offset(inset, base), Size(size.width - inset * 2, 1.dp.toPx()))
            strikes.forEach { (point, tall) ->
                val (at, color) = point
                val height = if (tall) 32.dp.toPx() else 20.dp.toPx()
                val x = inset + (size.width - inset * 2) * at.coerceIn(0f, 1f)
                drawRoundRect(
                    color,
                    Offset(x - bar / 2, base - height),
                    Size(bar, height),
                    CornerRadius(bar / 2),
                )
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            RunovaText(attack.stripFrom, style = RunovaType.mono.copy(fontSize = 10.5.sp), color = colors.mutedForeground)
            RunovaText(
                attack.stripCaption,
                Modifier.weight(1f),
                RunovaType.caption,
                colors.mutedForeground,
                align = androidx.compose.ui.text.style.TextAlign.Center,
            )
            RunovaText(attack.stripTo, style = RunovaType.mono.copy(fontSize = 10.5.sp), color = colors.mutedForeground)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Answers(attack: TrafficAttackDetailView) {
    val colors = RunovaTheme.colors
    val total = attack.answers.sumOf { it.count.toInt() }.coerceAtLeast(1)
    Section("How the server answered") {
        Row(Modifier.fillMaxWidth().height(8.dp).clip(CircleShape), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            attack.answers.forEach {
                Box(Modifier.weight(it.count.toFloat() / total).fillMaxHeight().background(bandColor(it.band)))
            }
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            attack.answers.forEach {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Box(Modifier.size(8.dp).clip(RoundedCornerShape(2.dp)).background(bandColor(it.band)))
                    RunovaText(it.label, style = RunovaType.small, color = colors.mutedForeground)
                    RunovaText(it.count.toString(), style = RunovaType.small.copy(fontWeight = FontWeight.SemiBold))
                }
            }
        }
    }
}

@Composable
private fun Pill(text: String, ink: Color, fill: Color) {
    RunovaText(
        text,
        Modifier.clip(RoundedCornerShape(5.dp)).background(fill).padding(horizontal = 6.dp, vertical = 1.dp),
        RunovaType.mono.copy(fontSize = 10.5.sp, lineHeight = 14.sp, fontWeight = FontWeight.SemiBold),
        ink,
        maxLines = 1,
    )
}

@Composable
private fun Requests(requests: List<TrafficRequestView>) {
    val colors = RunovaTheme.colors
    Section("Newest requests") {
        Column(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .border(1.dp, colors.foreground.copy(alpha = 0.06f), RoundedCornerShape(14.dp)),
        ) {
            requests.forEachIndexed { index, request ->
                if (index > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(colors.foreground.copy(alpha = 0.05f)))
                val band = bandColor(request.band)
                Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 9.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        RunovaText(request.time, style = RunovaType.mono.copy(fontSize = 11.sp), color = colors.mutedForeground)
                        Spacer(Modifier.weight(1f))
                        Pill(request.method, colors.foreground.copy(alpha = 0.8f), colors.foreground.copy(alpha = 0.07f))
                        Pill(
                            request.status,
                            if (request.band == TrafficAnswerBand.REFUSED) colors.mutedForeground else band,
                            if (request.band == TrafficAnswerBand.REFUSED) colors.foreground.copy(alpha = 0.07f) else band.copy(alpha = 0.15f),
                        )
                    }
                    RunovaText(request.path, style = RunovaType.mono.copy(fontSize = 12.sp, lineHeight = 16.sp), maxLines = 3)
                    request.host?.let { RunovaText(it, style = RunovaType.caption, color = colors.mutedForeground, maxLines = 1) }
                }
            }
        }
    }
}

@Composable
private fun Agents(attack: TrafficAttackDetailView) {
    val colors = RunovaTheme.colors
    Section("User agents") {
        attack.agents.forEach { agent ->
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    RunovaText(agent.agent, Modifier.weight(1f), RunovaType.mono.copy(fontSize = 11.5.sp), maxLines = 1)
                    RunovaText(agent.countLabel, style = RunovaType.small, color = colors.mutedForeground)
                }
                Box(Modifier.fillMaxWidth().height(3.dp).clip(CircleShape).background(colors.foreground.copy(alpha = 0.06f))) {
                    Box(Modifier.fillMaxWidth(agent.share.coerceIn(0f, 1f)).fillMaxHeight().clip(CircleShape).background(colors.foreground.copy(alpha = 0.35f)))
                }
            }
        }
    }
}

@Composable
private fun Note(text: String) {
    val colors = RunovaTheme.colors
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(colors.foreground.copy(alpha = 0.05f)).padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        RunovaIcon(RunovaIcons.Info, size = 15.dp, color = colors.mutedForeground)
        RunovaText(text, style = RunovaType.small, color = colors.mutedForeground)
    }
}

@Composable
private fun Tried(paths: List<String>) {
    val colors = RunovaTheme.colors
    Section("Paths it tried") {
        paths.forEach {
            RunovaText(
                it,
                Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(colors.foreground.copy(alpha = 0.04f)).padding(horizontal = 10.dp, vertical = 6.dp),
                RunovaType.mono.copy(fontSize = 12.sp),
            )
        }
    }
}

@Composable
private fun Others(related: List<TrafficRelatedView>, intents: TrafficIntents) {
    val colors = RunovaTheme.colors
    Section("Other attacks from this address") {
        related.forEach { other ->
            Row(
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .clickable(role = Role.Button) { intents.openAttack(other.id) }
                    .clearAndSetSemantics {
                        contentDescription = "${other.kindLabel} on ${other.site}, ${other.countLabel}, ${other.whenLabel}"
                    }
                    .padding(vertical = 8.dp, horizontal = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Box(Modifier.size(8.dp).clip(RoundedCornerShape(2.dp)).background(kindColor(other.kind)))
                Column(Modifier.weight(1f)) {
                    RunovaText(other.kindLabel, style = RunovaType.labelStrong, maxLines = 1)
                    RunovaText("on ${other.site} · ${other.countLabel}", style = RunovaType.small, color = colors.mutedForeground, maxLines = 1)
                }
                RunovaText(other.whenLabel, style = RunovaType.small, color = colors.mutedForeground)
                RunovaIcon(RunovaIcons.Right, size = 12.dp, color = colors.mutedForeground)
            }
        }
    }
}
