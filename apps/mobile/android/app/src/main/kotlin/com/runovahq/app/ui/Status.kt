package com.runovahq.app.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.BadgeTone
import com.runovahq.app.design.ChartTick
import com.runovahq.app.design.RunovaChartFrame
import com.runovahq.app.design.dashes
import com.runovahq.app.design.rememberChartGrowth
import com.runovahq.app.design.RunovaBadge
import com.runovahq.app.design.RunovaCard
import com.runovahq.app.design.RunovaSectionTitle
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIconTile
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaListRow
import com.runovahq.app.design.RunovaProgress
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaScreen
import com.runovahq.app.design.RunovaTopBar
import com.runovahq.app.design.RunovaType
import uniffi.runova_ffi.AppView
import uniffi.runova_ffi.ComputerItemView
import uniffi.runova_ffi.LimitChipView
import uniffi.runova_ffi.LimitState
import uniffi.runova_ffi.LimitWindowView
import uniffi.runova_ffi.ProviderState
import uniffi.runova_ffi.ProviderUsageView
import uniffi.runova_ffi.SystemStatsView
import uniffi.runova_ffi.UsageChartView
import kotlin.math.max
import kotlin.math.min

data class StatusIntents(
    val openProvider: (String) -> Unit = {},
    val closeProvider: () -> Unit = {},
)

private fun limitBadge(state: LimitState) = when (state) {
    LimitState.OK -> null
    LimitState.ESTIMATE -> "Estimate" to BadgeTone.Neutral
    LimitState.STALE -> "Out of date" to BadgeTone.Warning
    LimitState.UNAVAILABLE -> "Unavailable" to BadgeTone.Warning
}

private fun providerBadge(state: ProviderState) = when (state) {
    ProviderState.OK -> "Connected" to BadgeTone.Success
    ProviderState.CONNECT -> "Not connected" to BadgeTone.Neutral
    ProviderState.ERROR -> "Problem" to BadgeTone.Warning
}

/** The provider detail, when one is open. It takes over the whole device screen. */
@Composable
fun StatusOverlay(view: AppView, intents: StatusIntents): Boolean {
    val provider = view.status.providers.firstOrNull { it.providerId == view.status.detail } ?: return false
    ProviderScreen(provider, intents)
    return true
}

@Composable
fun StatusTab(view: AppView, intents: StatusIntents) {
    val system = view.status.system
    if (system == null) {
        LoadingRows()
        return
    }
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item { ComputerCard(system) }
        if (view.status.computer.isNotEmpty()) item(key = "computer") { ComputerList(view.status.computer) }
        items(view.status.limits, key = { it.providerId }) { LimitCard(it) }
        item { Heading("All providers") }
        items(view.status.providers, key = { "p/${it.providerId}" }) { ProviderRow(it, intents) }
    }
}

@Composable
private fun Heading(text: String) {
    RunovaSectionTitle(text)
}

@Composable
private fun Meter(label: String, value: String, percent: Double, detail: String, icon: String? = null) {
    val colors = RunovaTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (icon != null) RunovaIcon(icon, size = 14.dp, color = colors.primary)
            RunovaText(label, Modifier.weight(1f), RunovaType.label)
            RunovaText(value, style = RunovaType.label)
        }
        RunovaProgress(percent)
        RunovaText(detail, style = RunovaType.small, color = colors.mutedForeground)
    }
}

@Composable
private fun ComputerCard(system: SystemStatsView) {
    val colors = RunovaTheme.colors
    RunovaCard(Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Meter("CPU", system.cpuLabel, system.cpuPercent, system.cpuDetail, RunovaIcons.Cpu)
            Meter("Memory", "${system.memPercent.toInt()}%", system.memPercent, system.memLabel, RunovaIcons.Memory)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                RunovaIcon(RunovaIcons.Network, size = 14.dp, color = colors.primary)
                RunovaText(
                    "Down ${system.netDownLabel}, up ${system.netUpLabel}",
                    style = RunovaType.small,
                    color = colors.mutedForeground,
                )
            }
        }
    }
}

private fun computerIcon(id: String) = when {
    id.startsWith("run:") -> RunovaIcons.PlayCircle
    id.startsWith("plan:") -> RunovaIcons.Sparkles
    else -> namedComputerIcon(id)
}

private fun namedComputerIcon(id: String) = when (id) {
    "agents" -> RunovaIcons.Agent
    "window" -> RunovaIcons.PlayCircle
    "relay" -> RunovaIcons.Bolt
    "transfers" -> RunovaIcons.File
    "terminals" -> RunovaIcons.Terminal
    "sync" -> RunovaIcons.Cloud
    "github", "gitlab" -> RunovaIcons.Git
    "docker" -> RunovaIcons.Deploy
    "android" -> RunovaIcons.Mobile
    "keep-awake" -> RunovaIcons.Clock
    else -> RunovaIcons.Monitoring
}

/** The rest of the desktop's status bar: what this computer can tell with no window open. */
@Composable
private fun ComputerList(items: List<ComputerItemView>) {
    val colors = RunovaTheme.colors
    RunovaCard(Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Heading("On this computer")
            items.forEach { item ->
                val tone = if (item.attention) BadgeTone.Warning else BadgeTone.Neutral
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    RunovaIconTile(computerIcon(item.id), if (item.attention) BadgeTone.Warning else BadgeTone.Primary, size = 30.dp)
                    Column(Modifier.weight(1f)) {
                        RunovaText(item.title, style = RunovaType.label)
                        item.detail?.let { RunovaText(it, style = RunovaType.small, color = colors.mutedForeground) }
                    }
                    RunovaBadge(item.value, tone, dot = item.attention)
                }
            }
        }
    }
}

@Composable
private fun LimitCard(limit: LimitChipView) {
    val colors = RunovaTheme.colors
    val faded = limit.state == LimitState.STALE
    RunovaCard(Modifier.fillMaxWidth().alpha(if (faded) 0.7f else 1f)) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                RunovaIcon(RunovaIcons.Agent, size = 15.dp, color = colors.primary)
                RunovaText(limit.name, style = RunovaType.title)
                limit.plan?.let { RunovaBadge(it) }
                Box(Modifier.weight(1f))
                limitBadge(limit.state)?.let { (text, tone) -> RunovaBadge(text, tone) }
            }
            limit.windows.forEach { LimitWindow(it) }
            limit.problem?.takeIf { limit.state != LimitState.OK }?.let {
                RunovaText(it, style = RunovaType.small, color = colors.mutedForeground)
            }
        }
    }
}

@Composable
private fun LimitWindow(window: LimitWindowView) {
    Meter(window.label, window.percentLabel, window.percent, window.resetsLabel ?: "")
}

@Composable
private fun ProviderRow(provider: ProviderUsageView, intents: StatusIntents) {
    val (text, tone) = providerBadge(provider.state)
    RunovaListRow(
        title = provider.name,
        detail = provider.todayLabel?.let { "$it today" },
        icon = RunovaIcons.Agent,
        iconTone = tone,
        onClick = { intents.openProvider(provider.providerId) },
        trailing = { RunovaBadge(text, tone, dot = true) },
    )
}

@Composable
private fun ProviderScreen(provider: ProviderUsageView, intents: StatusIntents) {
    val colors = RunovaTheme.colors
    RunovaScreen(provider.name, onBack = intents.closeProvider) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            provider.error?.let { RunovaText(it, color = colors.destructive) }
            RunovaCard(Modifier.fillMaxWidth()) {
                Row {
                    Figure("Today", provider.todayLabel, Modifier.weight(1f))
                    Figure("7 days", provider.weekLabel, Modifier.weight(1f))
                    Figure("30 days", provider.monthLabel, Modifier.weight(1f))
                }
            }
            provider.chart?.let { UsageChart(it) }
        }
    }
}

@Composable
private fun Figure(label: String, value: String?, modifier: Modifier) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        RunovaText(label, style = RunovaType.caption, color = RunovaTheme.colors.mutedForeground)
        RunovaText(value ?: "None", style = RunovaType.title)
    }
}

/** Each day's spend as a bar, the average dashed across, and a finger on a day reads it out. */
@Composable
private fun UsageChart(chart: UsageChartView) {
    val colors = RunovaTheme.colors
    var picked by remember(chart) { mutableStateOf<Int?>(null) }
    val grow = rememberChartGrowth(chart)
    val count = chart.bars.size
    val ticks = listOf(0, count / 2, count - 1).distinct().map { ChartTick((it + 0.5f) / count, chart.bars[it].axis) }
    val bar = picked?.let { chart.bars.getOrNull(it) }
    RunovaCard(Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                RunovaText(chart.title, style = RunovaType.title)
                RunovaText(chart.subtitle, style = RunovaType.small, color = colors.mutedForeground)
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (bar != null) {
                    Box(Modifier.size(8.dp).clip(CircleShape).background(colors.primary))
                    RunovaText(bar.readout, style = RunovaType.labelStrong, maxLines = 1)
                } else {
                    val mark = colors.foreground.copy(alpha = 0.55f)
                    Canvas(Modifier.size(width = 16.dp, height = 8.dp)) {
                        drawLine(mark, Offset(0f, size.height / 2), Offset(size.width, size.height / 2), 1.5.dp.toPx(), pathEffect = dashes(4.dp, 3.dp))
                    }
                    RunovaText(chart.summary, style = RunovaType.small, color = colors.mutedForeground, maxLines = 1)
                }
            }
            RunovaChartFrame(
                chart.yLabels,
                ticks,
                "${chart.title}, ${chart.subtitle.lowercase()}. ${chart.summary}. Touch a day to read it.",
                onPick = { share -> picked = (share * count).toInt().coerceIn(0, count - 1) },
            ) { area -> drawBars(chart, area, picked, grow, colors.primary, colors.foreground, colors.mutedForeground) }
        }
    }
}

private fun DrawScope.drawBars(
    chart: UsageChartView,
    area: Rect,
    picked: Int?,
    grow: Float,
    fill: Color,
    ink: Color,
    quiet: Color,
) {
    val count = chart.bars.size
    val slot = area.width / count
    val width = min(slot * 0.62f, 26.dp.toPx())
    val radius = min(4.dp.toPx(), width / 2)
    val scaleTop = chart.max.toFloat().coerceAtLeast(Float.MIN_VALUE)
    chart.bars.forEachIndexed { i, bar ->
        val center = area.left + slot * (i + 0.5f)
        val left = center - width / 2
        if (picked == i) {
            drawRoundRect(
                ink.copy(alpha = 0.06f),
                Offset(center - slot / 2 + 1.dp.toPx(), area.top),
                Size(slot - 2.dp.toPx(), area.height),
                CornerRadius(6.dp.toPx()),
            )
        }
        if (bar.value <= 0.0) {
            drawRoundRect(quiet.copy(alpha = 0.3f), Offset(left, area.bottom - 2.dp.toPx()), Size(width, 2.dp.toPx()), CornerRadius(1.dp.toPx()))
            return@forEachIndexed
        }
        val height = max((bar.value.toFloat() / scaleTop).coerceIn(0f, 1f) * area.height * grow, 2.dp.toPx())
        val top = area.bottom - height
        val shape = Path().apply {
            addRoundRect(
                RoundRect(left, top, left + width, area.bottom, CornerRadius(radius), CornerRadius(radius), CornerRadius.Zero, CornerRadius.Zero),
            )
        }
        drawPath(
            shape,
            Brush.verticalGradient(listOf(fill, fill.copy(alpha = 0.55f)), startY = top, endY = area.bottom),
            alpha = if (picked == null || picked == i) 1f else 0.35f,
        )
    }
    if (chart.average > 0.0) {
        val y = area.bottom - (chart.average.toFloat() / scaleTop).coerceIn(0f, 1f) * area.height * grow
        drawLine(ink.copy(alpha = 0.55f), Offset(area.left, y), Offset(area.right, y), 1.5.dp.toPx(), pathEffect = dashes(4.dp, 3.dp))
    }
}
