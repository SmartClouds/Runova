package com.runovahq.app.ui

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.runovahq.app.design.BadgeTone
import com.runovahq.app.design.RingTone
import com.runovahq.app.design.RunovaBadge
import com.runovahq.app.design.RunovaCard
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIconTile
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaRing
import com.runovahq.app.design.RunovaSectionTitle
import com.runovahq.app.design.RunovaSegmented
import com.runovahq.app.design.RunovaShape
import com.runovahq.app.design.RunovaSkeleton
import com.runovahq.app.design.RunovaSparkline
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import kotlinx.coroutines.delay
import uniffi.runova_ffi.AppView
import uniffi.runova_ffi.CliLimitView
import uniffi.runova_ffi.CliLimitWindowView
import uniffi.runova_ffi.ConnectionView
import uniffi.runova_ffi.DashboardAgentsView
import uniffi.runova_ffi.DashboardHeroView
import uniffi.runova_ffi.DashboardNetworkView
import uniffi.runova_ffi.DashboardScreen
import uniffi.runova_ffi.DashboardTokensView
import uniffi.runova_ffi.DiskView
import uniffi.runova_ffi.GaugeTone
import uniffi.runova_ffi.LimitState
import uniffi.runova_ffi.GaugeView
import uniffi.runova_ffi.PingQuality
import uniffi.runova_ffi.PingView
import uniffi.runova_ffi.TrendView

/** The first tab after picking a computer (E179): how it is doing, where it is, and its AI use. */
@Composable
fun DashboardTab(view: AppView, connection: ConnectionView, go: (String) -> Unit) {
    val board = view.dashboard
    if (board.loading) {
        DashboardLoading()
        return
    }
    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 14.dp, bottom = 28.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item(key = "hero") { HeroCard(board, connection) }
        board.outdated?.let { note -> item(key = "outdated") { OutdatedCard(note) } }
        if (board.gauges.isNotEmpty()) item(key = "gauges") { GaugesCard(board.gauges) }
        if (board.trends.isNotEmpty()) item(key = "activity") { ActivityCard(board.trends, board.cores) }
        board.network?.let { network -> item(key = "network") { NetworkCard(network) } }
        board.tokens?.let { tokens -> item(key = "tokens") { TokensCard(tokens) { go("status") } } }
        if (board.limits.isNotEmpty()) {
            item(key = "limits") { LimitsHeading() }
            board.limits.forEachIndexed { i, limit -> item(key = "limit-$i") { CliLimitCard(limit) } }
        }
        if (board.disks.isNotEmpty()) item(key = "disks") { DisksCard(board.disks) }
        item(key = "tiles") { Tiles(view.projects.size, board.agents, go) }
    }
}

private fun RingTone(tone: GaugeTone) = when (tone) {
    GaugeTone.CALM -> RingTone.Calm
    GaugeTone.BUSY -> RingTone.Busy
    GaugeTone.HOT -> RingTone.Hot
}

@Composable
private fun DashboardLoading() {
    Column(
        Modifier.fillMaxSize().padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        listOf(120.dp, 150.dp, 200.dp).forEach { height ->
            RunovaCard(Modifier.fillMaxWidth().height(height)) {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    RunovaSkeleton(Modifier.fillMaxWidth(0.45f))
                    RunovaSkeleton(Modifier.fillMaxWidth(0.8f))
                    RunovaSkeleton(Modifier.fillMaxWidth(0.6f))
                }
            }
        }
    }
}

/** A dot that breathes while the numbers keep coming. */
@Composable
private fun LiveDot() {
    val colors = RunovaTheme.colors
    val pulse = rememberInfiniteTransition(label = "live")
    val grow by pulse.animateFloat(
        0f,
        1f,
        infiniteRepeatable(tween(1600, easing = LinearEasing), RepeatMode.Restart),
        label = "live",
    )
    Row(
        Modifier
            .clip(CircleShape)
            .background(colors.primary.copy(alpha = 0.12f))
            .padding(horizontal = 9.dp, vertical = 3.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Canvas(Modifier.size(8.dp)) {
            drawCircle(colors.primary.copy(alpha = 0.45f * (1f - grow)), size.minDimension / 2 * (1f + grow))
            drawCircle(colors.primary, size.minDimension / 2.6f)
        }
        RunovaText("Live", style = RunovaType.caption, color = colors.primary)
    }
}

@Composable
private fun HeroCard(board: DashboardScreen, connection: ConnectionView) {
    val colors = RunovaTheme.colors
    val hero: DashboardHeroView? = board.hero
    RunovaCard(
        Modifier
            .fillMaxWidth()
            // Clipped to the card's corners, so the light stays inside it.
            .clip(RoundedCornerShape(RunovaShape.lg + 2.dp))
            .drawBehind {
                // A soft green light from the top right corner.
                drawRect(
                    Brush.radialGradient(
                        listOf(colors.primary.copy(alpha = 0.22f), Color.Transparent),
                        center = Offset(size.width * 0.92f, 0f),
                        radius = size.width * 0.75f,
                    ),
                )
            },
        padding = PaddingValues(18.dp),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                RunovaIconTile(RunovaIcons.Systems, BadgeTone.Primary, size = 48.dp)
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    RunovaText(
                        hero?.name ?: connection.systemName,
                        style = RunovaType.heading.copy(fontSize = 20.sp, lineHeight = 26.sp),
                        maxLines = 1,
                    )
                    hero?.let {
                        RunovaText(it.systemLabel, style = RunovaType.small, color = colors.mutedForeground, maxLines = 1)
                    }
                }
                if (board.outdated == null && board.gauges.isNotEmpty()) LiveDot()
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                hero?.let { RunovaBadge(it.uptimeLabel, BadgeTone.Neutral) }
                hero?.versionLabel?.takeIf { it.isNotEmpty() }?.let { RunovaBadge(it, BadgeTone.Neutral) }
            }
            hero?.chipLabel?.takeIf { it.isNotEmpty() }?.let { chip ->
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    RunovaIcon(RunovaIcons.Cpu, size = 13.dp, color = colors.mutedForeground)
                    RunovaText(chip, style = RunovaType.small, color = colors.mutedForeground, maxLines = 2)
                }
            }
        }
    }
}

@Composable
private fun OutdatedCard(note: String) {
    val colors = RunovaTheme.colors
    RunovaCard(Modifier.fillMaxWidth()) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            RunovaIconTile(RunovaIcons.Info, BadgeTone.Warning, size = 34.dp)
            RunovaText(note, Modifier.weight(1f), RunovaType.small, colors.foreground)
        }
    }
}

@Composable
private fun GaugesCard(gauges: List<GaugeView>) {
    val colors = RunovaTheme.colors
    RunovaCard(Modifier.fillMaxWidth(), padding = PaddingValues(horizontal = 8.dp, vertical = 16.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
            gauges.forEach { gauge ->
                Column(
                    Modifier.weight(1f),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    RunovaRing(
                        (gauge.percent / 100).toFloat(),
                        RingTone(gauge.tone),
                        gauge.description,
                        size = if (gauges.size > 2) 92.dp else 108.dp,
                    ) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            RunovaText(gauge.valueLabel, style = RunovaType.heading.copy(fontSize = 19.sp, lineHeight = 22.sp))
                            RunovaText(gauge.label, style = RunovaType.caption, color = colors.mutedForeground)
                        }
                    }
                    RunovaText(gauge.detail ?: " ", style = RunovaType.small, color = colors.mutedForeground, maxLines = 1)
                }
            }
        }
    }
}

@Composable
private fun CardHeading(title: String, trailing: @Composable () -> Unit = {}) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        RunovaSectionTitle(title, Modifier.weight(1f))
        trailing()
    }
}

@Composable
private fun ActivityCard(trends: List<TrendView>, cores: List<Double>) {
    val colors = RunovaTheme.colors
    var picked by remember { mutableIntStateOf(0) }
    val trend = trends.getOrNull(picked) ?: trends.first()
    RunovaCard(Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            CardHeading("Activity") {
                RunovaText("Last 2 minutes", style = RunovaType.caption, color = colors.mutedForeground)
            }
            RunovaSegmented(trends.map { it.label }, picked, { picked = it })
            Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                RunovaText(trend.valueLabel, style = RunovaType.heading.copy(fontSize = 26.sp, lineHeight = 30.sp))
                RunovaText(
                    trend.summary,
                    Modifier.weight(1f).padding(bottom = 3.dp),
                    RunovaType.small,
                    colors.mutedForeground,
                    maxLines = 2,
                )
            }
            Box(Modifier.fillMaxWidth().height(118.dp)) {
                RunovaSparkline(
                    trend.points.map { it.toFloat() },
                    "${trend.label}, ${trend.summary}",
                    Modifier.fillMaxSize(),
                    second = trend.second.map { it.toFloat() },
                )
                RunovaText(
                    trend.scaleLabel,
                    Modifier.align(Alignment.TopStart),
                    RunovaType.caption.copy(fontSize = 10.sp),
                    colors.mutedForeground.copy(alpha = 0.8f),
                )
            }
            if (trend.second.isNotEmpty()) {
                Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    LegendDot(colors.primary, "Download")
                    LegendDot(colors.foreground.copy(alpha = 0.45f), "Upload")
                }
            }
            if (cores.isNotEmpty() && trend.id == "cpu") CoreStrip(cores)
        }
    }
}

@Composable
private fun LegendDot(color: Color, text: String) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(Modifier.size(8.dp).clip(CircleShape).background(color))
        RunovaText(text, style = RunovaType.caption, color = RunovaTheme.colors.mutedForeground)
    }
}

/** Each core as a small bar, in the ring's colours. */
@Composable
private fun CoreStrip(cores: List<Double>) {
    val colors = RunovaTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        RunovaText("${cores.size} cores", style = RunovaType.caption, color = colors.mutedForeground)
        Canvas(
            Modifier
                .fillMaxWidth()
                .height(30.dp)
                .semantics { contentDescription = "Load on each of ${cores.size} cores" },
        ) {
            val gap = 3.dp.toPx()
            val width = (size.width - gap * (cores.size - 1)) / cores.size
            val radius = CornerRadius(minOf(width / 2, 3.dp.toPx()))
            cores.forEachIndexed { i, load ->
                val x = i * (width + gap)
                drawRoundRect(colors.foreground.copy(alpha = 0.07f), Offset(x, 0f), Size(width, size.height), radius)
                val share = load.toFloat().coerceIn(0f, 1f)
                val ink = when {
                    share >= 0.9f -> colors.destructive
                    share >= 0.75f -> colors.warning
                    else -> colors.primary
                }
                val height = maxOf(size.height * share, 2.dp.toPx())
                drawRoundRect(ink, Offset(x, size.height - height), Size(width, height), radius)
            }
        }
    }
}

@Composable
private fun CopyRow(label: String, value: String, leading: (@Composable () -> Unit)? = null) {
    val colors = RunovaTheme.colors
    val clipboard = LocalClipboardManager.current
    var copied by remember { mutableStateOf(false) }
    LaunchedEffect(copied) {
        if (copied) {
            delay(1600)
            copied = false
        }
    }
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .clickable(role = Role.Button) {
                clipboard.setText(AnnotatedString(value))
                copied = true
            }
            .semantics(mergeDescendants = true) { contentDescription = "Copy $value" }
            .padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        leading?.invoke()
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            RunovaText(label, style = RunovaType.caption, color = colors.mutedForeground, maxLines = 1)
            RunovaText(value, style = RunovaType.labelStrong.copy(fontFamily = FontFamily.Monospace), maxLines = 1)
        }
        if (copied) {
            RunovaBadge("Copied", BadgeTone.Primary)
        } else {
            RunovaIcon(RunovaIcons.Copy, size = 14.dp, color = colors.mutedForeground)
        }
    }
}

@Composable
private fun Rate(icon: String, label: String, value: String, tint: Color, modifier: Modifier) {
    val colors = RunovaTheme.colors
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Box(
            Modifier.size(34.dp).clip(CircleShape).background(tint.copy(alpha = 0.13f)),
            contentAlignment = Alignment.Center,
        ) { RunovaIcon(icon, size = 14.dp, color = tint) }
        Column {
            RunovaText(value, style = RunovaType.title, maxLines = 1)
            RunovaText(label, style = RunovaType.caption, color = colors.mutedForeground)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun NetworkCard(network: DashboardNetworkView) {
    val colors = RunovaTheme.colors
    RunovaCard(Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            CardHeading("Network")
            Row(Modifier.fillMaxWidth()) {
                Rate(RunovaIcons.Pull, "Download", network.downLabel, colors.primary, Modifier.weight(1f))
                Rate(RunovaIcons.Push, "Upload", network.upLabel, colors.foreground.copy(alpha = 0.75f), Modifier.weight(1f))
            }
            Divider()
            network.publicIp?.let { ip ->
                CopyRow(
                    listOfNotNull("Public address", network.country).joinToString(" · "),
                    ip,
                    leading = {
                        Box(
                            Modifier.size(34.dp).clip(CircleShape).background(colors.foreground.copy(alpha = 0.06f)),
                            contentAlignment = Alignment.Center,
                        ) {
                            val flag = network.flag
                            if (flag != null) {
                                RunovaText(flag, style = RunovaType.title.copy(fontSize = 18.sp))
                            } else {
                                RunovaIcon(RunovaIcons.Globe, size = 14.dp, color = colors.primary)
                            }
                        }
                    },
                )
            }
            if (network.publicIp == null) {
                RunovaText(
                    "The public address is unknown. The computer may be offline.",
                    style = RunovaType.small,
                    color = colors.mutedForeground,
                )
            }
            network.addresses.forEach { address ->
                CopyRow(
                    address.name,
                    address.address,
                    leading = {
                        Box(
                            Modifier.size(34.dp).clip(CircleShape).background(colors.foreground.copy(alpha = 0.06f)),
                            contentAlignment = Alignment.Center,
                        ) { RunovaIcon(RunovaIcons.Network, size = 13.dp, color = colors.mutedForeground) }
                    },
                )
            }
            if (network.pings.isNotEmpty()) {
                Divider()
                RunovaText("Reaching out", style = RunovaType.caption, color = colors.mutedForeground)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    network.pings.forEach { PingChip(it) }
                }
            }
        }
    }
}

@Composable
private fun Divider() {
    Box(Modifier.fillMaxWidth().height(1.dp).background(RunovaTheme.colors.foreground.copy(alpha = 0.07f)))
}

@Composable
private fun PingChip(ping: PingView) {
    val colors = RunovaTheme.colors
    val ink = when (ping.quality) {
        PingQuality.GOOD -> colors.primary
        PingQuality.FAIR -> colors.warning
        PingQuality.POOR -> colors.destructive
        PingQuality.DOWN -> colors.mutedForeground
    }
    Row(
        Modifier
            .clip(CircleShape)
            .background(colors.foreground.copy(alpha = 0.05f))
            .padding(horizontal = 10.dp, vertical = 6.dp)
            .semantics(mergeDescendants = true) {},
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(7.dp),
    ) {
        Box(Modifier.size(7.dp).clip(CircleShape).background(ink))
        RunovaText(ping.host, style = RunovaType.small, maxLines = 1)
        RunovaText(ping.latencyLabel, style = RunovaType.small.copy(fontWeight = FontWeight.SemiBold), color = ink, maxLines = 1)
    }
}

private fun colorOf(hex: String, fallback: Color): Color =
    runCatching { Color(android.graphics.Color.parseColor(hex)) }.getOrDefault(fallback)

@Composable
private fun TokensCard(tokens: DashboardTokensView, onLimits: () -> Unit) {
    val colors = RunovaTheme.colors
    RunovaCard(Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            CardHeading("AI tokens") {
                Row(
                    Modifier
                        .clip(CircleShape)
                        .clickable(role = Role.Button, onClick = onLimits)
                        .padding(horizontal = 6.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    RunovaText("See limits", style = RunovaType.small.copy(fontWeight = FontWeight.SemiBold), color = colors.primary)
                    RunovaIcon(RunovaIcons.Forward, size = 10.dp, color = colors.primary)
                }
            }
            Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                RunovaText(tokens.todayLabel, style = RunovaType.heading.copy(fontSize = 32.sp, lineHeight = 36.sp))
                Column(Modifier.weight(1f).padding(bottom = 3.dp)) {
                    RunovaText("tokens today", style = RunovaType.small, color = colors.mutedForeground)
                }
                tokens.todayCostLabel?.let { RunovaBadge(it, BadgeTone.Primary) }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Figure("7 days", tokens.weekLabel, tokens.weekCostLabel, Modifier.weight(1f))
                Figure("30 days", tokens.monthLabel, tokens.monthCostLabel, Modifier.weight(1f))
            }
            if (tokens.empty) {
                RunovaText("No AI tokens this week", style = RunovaType.small, color = colors.mutedForeground)
            }
            if (tokens.bars.isNotEmpty()) TokenBars(tokens)
            if (tokens.providers.isNotEmpty()) Shares(tokens)
        }
    }
}

@Composable
private fun Figure(label: String, value: String, cost: String?, modifier: Modifier) {
    val colors = RunovaTheme.colors
    Column(
        modifier
            .clip(RoundedCornerShape(12.dp))
            .background(colors.foreground.copy(alpha = 0.04f))
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        RunovaText(label, style = RunovaType.caption, color = colors.mutedForeground)
        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            RunovaText(value, style = RunovaType.title)
            cost?.let { RunovaText(it, style = RunovaType.small, color = colors.mutedForeground) }
        }
    }
}

/** A bar a day, today brightest, and a finger on a day reads it out. */
@Composable
private fun TokenBars(tokens: DashboardTokensView) {
    val colors = RunovaTheme.colors
    var picked by remember(tokens) { mutableStateOf<Int?>(null) }
    val bars = tokens.bars
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        RunovaText(
            picked?.let { bars.getOrNull(it)?.readout } ?: tokens.averageLabel,
            style = RunovaType.small,
            color = if (picked != null) colors.foreground else colors.mutedForeground,
            maxLines = 1,
        )
        Row(
            Modifier.fillMaxWidth().height(64.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp),
            verticalAlignment = Alignment.Bottom,
        ) {
            bars.forEachIndexed { i, bar ->
                val last = i == bars.lastIndex
                val on = picked == i
                Box(
                    Modifier
                        .weight(1f)
                        .fillMaxHeight()
                        .clickable(role = Role.Button) { picked = if (on) null else i }
                        .semantics { contentDescription = bar.readout },
                    contentAlignment = Alignment.BottomCenter,
                ) {
                    Box(
                        Modifier
                            .fillMaxWidth()
                            .fillMaxHeight(bar.value.toFloat().coerceIn(0.04f, 1f))
                            .clip(RoundedCornerShape(topStart = 4.dp, topEnd = 4.dp, bottomStart = 2.dp, bottomEnd = 2.dp))
                            .background(
                                when {
                                    on || last -> colors.primary
                                    else -> colors.primary.copy(alpha = 0.38f)
                                },
                            ),
                    )
                }
            }
        }
        Row(Modifier.fillMaxWidth()) {
            RunovaText(bars.first().axis, Modifier.weight(1f), RunovaType.caption.copy(fontSize = 10.sp), colors.mutedForeground)
            RunovaText(bars.last().axis, style = RunovaType.caption.copy(fontSize = 10.sp), color = colors.mutedForeground)
        }
    }
}

/** This week's tokens split by provider, as one bar and a legend under it. */
@Composable
private fun Shares(tokens: DashboardTokensView) {
    val colors = RunovaTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        RunovaText("This week by provider", style = RunovaType.caption, color = colors.mutedForeground)
        Row(Modifier.fillMaxWidth().height(10.dp).clip(CircleShape), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            tokens.providers.forEach { share ->
                Box(
                    Modifier
                        .weight(share.share.toFloat().coerceAtLeast(0.01f))
                        .fillMaxHeight()
                        .background(colorOf(share.color, colors.primary)),
                )
            }
        }
        tokens.providers.forEach { share ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Box(Modifier.size(10.dp).clip(RoundedCornerShape(3.dp)).background(colorOf(share.color, colors.primary)))
                RunovaText(share.name, Modifier.weight(1f), RunovaType.label, maxLines = 1)
                RunovaText(share.tokensLabel, style = RunovaType.small, color = colors.mutedForeground)
                RunovaText(
                    share.percentLabel,
                    Modifier.width(40.dp),
                    RunovaType.small.copy(fontWeight = FontWeight.SemiBold),
                    align = TextAlign.End,
                )
            }
        }
    }
}

/** Over the CLIs' cards: the reset times under it are on this phone's clock. */
@Composable
private fun LimitsHeading() {
    Row(
        Modifier.fillMaxWidth().padding(start = 4.dp, end = 4.dp, top = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RunovaSectionTitle("AI limits", Modifier.weight(1f))
        RunovaText("Times on this phone", style = RunovaType.caption, color = RunovaTheme.colors.mutedForeground)
    }
}

private fun badgeOf(state: LimitState) = when (state) {
    LimitState.OK -> BadgeTone.Primary
    LimitState.ESTIMATE -> BadgeTone.Neutral
    LimitState.STALE -> BadgeTone.Warning
    LimitState.UNAVAILABLE -> BadgeTone.Danger
}

/** One CLI: its plan, what it spent, and each limit with what is left and when it starts again (E180). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CliLimitCard(limit: CliLimitView) {
    val colors = RunovaTheme.colors
    val accent = colorOf(limit.color, colors.primary)
    RunovaCard(Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Box(
                    Modifier.size(40.dp).clip(RoundedCornerShape(12.dp)).background(accent.copy(alpha = 0.16f)),
                    contentAlignment = Alignment.Center,
                ) {
                    RunovaIcon(RunovaIcons.Agent, size = 18.dp, color = accent)
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    // The badges go under the name when they do not fit beside it, so the name stays whole.
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                        itemVerticalAlignment = Alignment.CenterVertically,
                    ) {
                        RunovaText(limit.name, style = RunovaType.title, maxLines = 1)
                        limit.plan?.let { RunovaBadge(it, BadgeTone.Neutral) }
                        limit.stateLabel?.let { RunovaBadge(it, badgeOf(limit.state), dot = true) }
                    }
                    RunovaText(
                        "${limit.todayLabel} · ${limit.weekLabel}",
                        style = RunovaType.small,
                        color = colors.mutedForeground,
                        maxLines = 1,
                    )
                }
            }
            limit.windows.forEach { LimitWindow(it) }
            limit.note?.let { note ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    RunovaIcon(RunovaIcons.Info, Modifier.padding(top = 3.dp), size = 12.dp, color = colors.mutedForeground)
                    RunovaText(note, style = RunovaType.small, color = colors.mutedForeground)
                }
            }
        }
    }
}

@Composable
private fun LimitWindow(window: CliLimitWindowView) {
    val colors = RunovaTheme.colors
    val tint = when (window.tone) {
        GaugeTone.CALM -> colors.primary
        GaugeTone.BUSY -> colors.warning
        GaugeTone.HOT -> colors.destructive
    }
    Column(
        Modifier.fillMaxWidth().semantics(mergeDescendants = true) { contentDescription = window.description },
        verticalArrangement = Arrangement.spacedBy(7.dp),
    ) {
        Row(verticalAlignment = Alignment.Bottom) {
            RunovaText(window.label, Modifier.weight(1f), RunovaType.label, maxLines = 1)
            window.leftLabel?.let {
                RunovaText(it, style = RunovaType.label.copy(fontWeight = FontWeight.SemiBold), color = tint)
            }
        }
        window.used?.let { used ->
            Box(
                Modifier
                    .fillMaxWidth()
                    .height(8.dp)
                    .clip(CircleShape)
                    .background(colors.foreground.copy(alpha = 0.08f)),
            ) {
                Box(
                    Modifier
                        .fillMaxWidth(used.toFloat().coerceIn(0.02f, 1f))
                        .fillMaxHeight()
                        .clip(CircleShape)
                        .background(Brush.horizontalGradient(listOf(tint.copy(alpha = 0.65f), tint))),
                )
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            RunovaText(window.usedLabel, Modifier.weight(1f), RunovaType.small, colors.mutedForeground, maxLines = 1)
            window.resetInLabel?.let { RunovaText(it, style = RunovaType.small, color = colors.mutedForeground) }
        }
        window.resetLabel?.let { reset ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                RunovaIcon(RunovaIcons.Clock, size = 11.dp, color = tint)
                RunovaText(reset, style = RunovaType.small.copy(fontWeight = FontWeight.Medium))
            }
        }
    }
}

@Composable
private fun DisksCard(disks: List<DiskView>) {
    val colors = RunovaTheme.colors
    RunovaCard(Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            CardHeading("Storage")
            disks.forEach { disk ->
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    RunovaIconTile(RunovaIcons.Server, BadgeTone.Neutral, size = 34.dp)
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        RunovaText(disk.label, style = RunovaType.label, maxLines = 1)
                        RunovaText(
                            "Read ${disk.readLabel} · Write ${disk.writeLabel}",
                            style = RunovaType.small,
                            color = colors.mutedForeground,
                            maxLines = 1,
                        )
                    }
                    disk.tempLabel?.let { RunovaBadge(it, BadgeTone.Neutral) }
                }
            }
        }
    }
}

@Composable
private fun Tiles(projects: Int, agents: DashboardAgentsView?, go: (String) -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Tile(
            RunovaIcons.Folder,
            projects.toString(),
            "Projects",
            BadgeTone.Primary,
            Modifier.weight(1f),
        ) { go("projects") }
        val waiting = agents?.waiting?.toInt() ?: 0
        val working = agents?.working?.toInt() ?: 0
        Tile(
            RunovaIcons.Agent,
            (working + waiting).toString(),
            if (agents == null) "Agents" else "$working working, $waiting waiting",
            if (waiting > 0) BadgeTone.Warning else BadgeTone.Primary,
            Modifier.weight(1f),
        ) { go("clis") }
    }
}

@Composable
private fun Tile(icon: String, value: String, label: String, tone: BadgeTone, modifier: Modifier, onClick: () -> Unit) {
    val colors = RunovaTheme.colors
    RunovaCard(
        modifier.clip(RoundedCornerShape(16.dp)).clickable(role = Role.Button, onClick = onClick),
        padding = PaddingValues(14.dp),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                RunovaIconTile(icon, tone, size = 32.dp)
                Spacer(Modifier.weight(1f))
                RunovaIcon(RunovaIcons.Forward, size = 10.dp, color = colors.mutedForeground.copy(alpha = 0.6f))
            }
            Column(Modifier.alpha(1f)) {
                RunovaText(value, style = RunovaType.heading.copy(fontSize = 22.sp, lineHeight = 26.sp))
                RunovaText(label, style = RunovaType.small, color = colors.mutedForeground, maxLines = 1)
            }
        }
    }
}
