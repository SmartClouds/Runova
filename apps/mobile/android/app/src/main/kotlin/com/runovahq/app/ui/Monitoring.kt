package com.runovahq.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.runovahq.app.design.BadgeTone
import com.runovahq.app.design.ButtonKind
import com.runovahq.app.design.ChartTick
import com.runovahq.app.design.RunovaBadge
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaChartFrame
import com.runovahq.app.design.RunovaHeroIcon
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIconTile
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaListRow
import com.runovahq.app.design.RunovaScreen
import com.runovahq.app.design.RunovaSectionTitle
import com.runovahq.app.design.RunovaSkeleton
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import com.runovahq.app.design.dashes
import com.runovahq.app.design.rememberChartGrowth
import com.runovahq.app.design.runovaGlass
import uniffi.runova_ffi.AppView
import uniffi.runova_ffi.MonitorChartView
import uniffi.runova_ffi.MonitorCheckView
import uniffi.runova_ffi.MonitorDetailView
import uniffi.runova_ffi.MonitorFactView
import uniffi.runova_ffi.MonitorFilter
import uniffi.runova_ffi.MonitorIncidentView
import uniffi.runova_ffi.MonitorServiceView
import uniffi.runova_ffi.MonitorSource
import uniffi.runova_ffi.MonitorState
import uniffi.runova_ffi.MonitorSummaryView
import uniffi.runova_ffi.MonitorView

/** How many checks a strip holds, as the desktop's cards do. Fewer checks leave empty slots. */
private const val STRIP_SLOTS = 30

internal fun monitorTone(state: MonitorState) = when (state) {
    MonitorState.UP -> BadgeTone.Success
    MonitorState.DEGRADED -> BadgeTone.Warning
    MonitorState.DOWN -> BadgeTone.Danger
    MonitorState.PAUSED, MonitorState.UNKNOWN -> BadgeTone.Neutral
}

private fun stateIcon(state: MonitorState) = when (state) {
    MonitorState.UP -> RunovaIcons.Success
    MonitorState.DEGRADED -> RunovaIcons.Warning
    MonitorState.DOWN -> RunovaIcons.Error
    MonitorState.PAUSED -> RunovaIcons.Stop
    MonitorState.UNKNOWN -> RunovaIcons.Clock
}

@Composable
private fun stateInk(state: MonitorState): Color {
    val colors = RunovaTheme.colors
    return when (state) {
        MonitorState.UP -> colors.success
        MonitorState.DEGRADED -> colors.warning
        MonitorState.DOWN -> colors.destructive
        MonitorState.PAUSED, MonitorState.UNKNOWN -> colors.mutedForeground
    }
}

/** The worst state on show sets the summary's colour. */
private fun summaryState(summary: MonitorSummaryView) = when {
    summary.down > 0u -> MonitorState.DOWN
    summary.degraded > 0u -> MonitorState.DEGRADED
    summary.up > 0u -> MonitorState.UP
    else -> MonitorState.UNKNOWN
}

/** The open monitor, or the Errors screens reached from Monitoring, take over the screen. */
@Composable
fun MonitorOverlay(view: AppView, intents: MonitoringIntents): Boolean {
    if (ErrorsOverlay(view, intents)) return true
    val detail = view.monitoring.detail ?: return false
    MonitorScreen(detail, intents)
    return true
}

@Composable
fun MonitoringTab(view: AppView, intents: MonitoringIntents) {
    val screen = view.monitoring
    if (screen.local.isEmpty() && screen.cloud.isEmpty() && screen.loading) {
        LoadingRows()
        return
    }
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item(key = "pulse") { PulseCard(screen.summary, screen.filter, intents.filter) }
        // Errors come through the computer, so the row is there only while one is open.
        if (view.connection != null) {
            item(key = "errors") {
                RunovaListRow(
                    title = "Errors",
                    detail = "Issues Sentry reports to this computer",
                    icon = RunovaIcons.Warning,
                    iconTone = BadgeTone.Danger,
                    onClick = intents.openErrors,
                )
            }
        }
        screen.emptyNote?.let { note ->
            item(key = "empty") { QuietNote(note, RunovaIcons.Filter) }
        }
        screen.groups.forEach { group ->
            item(key = "g/${group.title}") {
                Row(
                    Modifier.fillMaxWidth().padding(top = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    RunovaSectionTitle(group.title, Modifier.weight(1f))
                    if (group.monitors.isNotEmpty()) {
                        RunovaText(
                            group.monitors.size.toString(),
                            style = RunovaType.caption,
                            color = RunovaTheme.colors.mutedForeground,
                        )
                    }
                }
            }
            group.note?.let { note ->
                item(key = "n/${group.title}") { QuietNote(note, if (group.title == "Runova Cloud") RunovaIcons.Cloud else RunovaIcons.Server) }
            }
            items(group.monitors, key = { "${it.source}/${it.id}" }) { MonitorCard(it) { intents.open(it.id) } }
        }
    }
}

@Composable
private fun QuietNote(text: String, icon: String) {
    val colors = RunovaTheme.colors
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(colors.foreground.copy(alpha = 0.03f))
            .border(1.dp, colors.foreground.copy(alpha = 0.06f), RoundedCornerShape(14.dp))
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        RunovaIcon(icon, size = 13.dp, color = colors.mutedForeground)
        RunovaText(text, style = RunovaType.small, color = colors.mutedForeground)
    }
}

/** How the day went across every monitor, and a tile per state that narrows the list to it. */
@Composable
private fun PulseCard(summary: MonitorSummaryView, filter: MonitorFilter, onFilter: (MonitorFilter) -> Unit) {
    val colors = RunovaTheme.colors
    val worst = summaryState(summary)
    Column(
        Modifier.fillMaxWidth().runovaGlass().padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            RunovaHeroIcon(RunovaIcons.Monitoring, if (worst == MonitorState.UNKNOWN) BadgeTone.Primary else monitorTone(worst))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                RunovaText(
                    summary.uptimeLabel ?: "No checks yet",
                    style = RunovaType.heading.copy(
                        fontSize = if (summary.uptimeLabel != null) 30.sp else 20.sp,
                        lineHeight = 34.sp,
                        fontWeight = FontWeight.Bold,
                    ),
                    maxLines = 1,
                )
                RunovaText(summary.caption, style = RunovaType.small, color = colors.mutedForeground)
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.size(8.dp).clip(CircleShape).background(stateInk(worst)))
            RunovaText(summary.headline, style = RunovaType.labelStrong, color = if (worst == MonitorState.UNKNOWN) colors.foreground else stateInk(worst))
        }
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                StateTile("Up", MonitorState.UP, summary.up, filter == MonitorFilter.UP, Modifier.weight(1f)) { onFilter(MonitorFilter.UP) }
                StateTile("Degraded", MonitorState.DEGRADED, summary.degraded, filter == MonitorFilter.DEGRADED, Modifier.weight(1f)) { onFilter(MonitorFilter.DEGRADED) }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                StateTile("Down", MonitorState.DOWN, summary.down, filter == MonitorFilter.DOWN, Modifier.weight(1f)) { onFilter(MonitorFilter.DOWN) }
                StateTile("Paused", MonitorState.PAUSED, summary.paused, filter == MonitorFilter.PAUSED, Modifier.weight(1f)) { onFilter(MonitorFilter.PAUSED) }
            }
        }
    }
}

@Composable
private fun StateTile(label: String, state: MonitorState, count: UInt, chosen: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val colors = RunovaTheme.colors
    val ink = stateInk(state)
    val shape = RoundedCornerShape(14.dp)
    val lit = count > 0u && state != MonitorState.PAUSED
    Column(
        modifier
            .clip(shape)
            .background(if (chosen) colors.primary.copy(alpha = 0.10f) else colors.foreground.copy(alpha = 0.03f))
            .border(1.dp, if (chosen) colors.primary.copy(alpha = 0.35f) else colors.foreground.copy(alpha = 0.07f), shape)
            .clickable(remember { MutableInteractionSource() }, null, role = Role.Button, onClick = onClick)
            .semantics {
                contentDescription = "$label, $count"
                selected = chosen
            }
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            RunovaIcon(stateIcon(state), size = 12.dp, color = if (count > 0u) ink else colors.mutedForeground.copy(alpha = 0.6f))
            RunovaText(label, style = RunovaType.caption, color = colors.mutedForeground, maxLines = 1)
        }
        RunovaText(
            count.toString(),
            style = RunovaType.heading.copy(fontSize = 22.sp, lineHeight = 24.sp, fontWeight = FontWeight.Bold),
            color = if (lit) ink else colors.foreground,
        )
    }
}

/** One monitor: what and where it is, how it is doing, and its last checks as a strip. */
@Composable
private fun MonitorCard(monitor: MonitorView, onOpen: () -> Unit) {
    val colors = RunovaTheme.colors
    val shape = RoundedCornerShape(18.dp)
    val edge = when (monitor.state) {
        MonitorState.DEGRADED -> Modifier.border(1.dp, colors.warning.copy(alpha = 0.35f), shape)
        MonitorState.DOWN -> Modifier.border(1.dp, colors.destructive.copy(alpha = 0.4f), shape)
        else -> Modifier
    }
    Column(
        Modifier
            .fillMaxWidth()
            .runovaGlass(shape)
            .then(edge)
            .clickable(remember { MutableInteractionSource() }, null, role = Role.Button, onClick = onOpen)
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            RunovaIconTile(
                if (monitor.source == MonitorSource.CLOUD) RunovaIcons.Cloud else RunovaIcons.Monitoring,
                monitorTone(monitor.state),
            )
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                RunovaText(monitor.name, style = RunovaType.title, maxLines = 1)
                MetaLine(monitor)
            }
            RunovaBadge(monitor.stateLabel, monitorTone(monitor.state), dot = true)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            CardFact("Response", monitor.latencyLabel ?: "None", Modifier.weight(1f))
            CardFact("Uptime, 24 h", monitor.uptimeLabel ?: "None", Modifier.weight(1f))
            CardFact("Every", monitor.intervalLabel ?: "Not set", Modifier.weight(1f))
        }
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            CheckStrip(monitor.checks, monitor.checksLabel, Modifier.height(22.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                RunovaText(monitor.checksLabel, Modifier.weight(1f), RunovaType.caption, colors.mutedForeground, maxLines = 1)
                listOfNotNull(monitor.checkedLabel, monitor.nextLabel).takeIf { it.isNotEmpty() }?.let {
                    RunovaText(it.joinToString(" · "), style = RunovaType.caption, color = colors.mutedForeground, maxLines = 1)
                }
            }
        }
        monitor.detail?.let { Callout(it, monitor.state) }
        monitor.servicesLabel?.let { label ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                RunovaIcon(RunovaIcons.Checklist, size = 12.dp, color = colors.mutedForeground)
                RunovaText(label, style = RunovaType.small, color = colors.mutedForeground, maxLines = 1)
            }
        }
    }
}

@Composable
private fun MetaLine(monitor: MonitorView) {
    val colors = RunovaTheme.colors
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        val parts = listOfNotNull(monitor.place, monitor.address, monitor.version)
        if (parts.isEmpty()) {
            RunovaText(
                if (monitor.source == MonitorSource.CLOUD) "Runova Cloud" else "This computer",
                style = RunovaType.small,
                color = colors.mutedForeground,
                maxLines = 1,
            )
        } else {
            RunovaText(parts.joinToString(" · "), style = RunovaType.small, color = colors.mutedForeground, maxLines = 1)
        }
    }
}

@Composable
private fun CardFact(label: String, value: String, modifier: Modifier) {
    val colors = RunovaTheme.colors
    Column(
        modifier
            .clip(RoundedCornerShape(12.dp))
            .background(colors.foreground.copy(alpha = 0.035f))
            .padding(horizontal = 10.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        RunovaText(label, style = RunovaType.caption, color = colors.mutedForeground, maxLines = 1)
        RunovaText(value, style = RunovaType.labelStrong, maxLines = 1)
    }
}

/** The problem in a line, tinted by how bad it is. A healthy monitor's line stays quiet. */
@Composable
private fun Callout(text: String, state: MonitorState) {
    val colors = RunovaTheme.colors
    val bad = state == MonitorState.DOWN || state == MonitorState.DEGRADED
    val ink = if (bad) stateInk(state) else colors.mutedForeground
    val shape = RoundedCornerShape(12.dp)
    Row(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(if (bad) ink.copy(alpha = 0.10f) else colors.foreground.copy(alpha = 0.035f))
            .border(1.dp, if (bad) ink.copy(alpha = 0.25f) else Color.Transparent, shape)
            .padding(horizontal = 12.dp, vertical = 9.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        RunovaIcon(if (bad) RunovaIcons.Warning else RunovaIcons.Info, Modifier.padding(top = 2.dp), size = 12.dp, color = ink)
        RunovaText(text, style = RunovaType.small, color = if (bad) colors.foreground else colors.mutedForeground)
    }
}

/** The last checks as bars, oldest on the left, the way status pages draw them. */
@Composable
private fun CheckStrip(checks: List<MonitorCheckView>, description: String, modifier: Modifier = Modifier) {
    val colors = RunovaTheme.colors
    val shown = checks.takeLast(STRIP_SLOTS)
    val empty = STRIP_SLOTS - shown.size
    Row(
        modifier.fillMaxWidth().semantics { contentDescription = description },
        horizontalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        repeat(empty) {
            Box(Modifier.weight(1f).fillMaxHeight().clip(RoundedCornerShape(2.dp)).background(colors.foreground.copy(alpha = 0.07f)))
        }
        shown.forEach { check ->
            val ink = when (check.state) {
                MonitorState.UP -> colors.success.copy(alpha = 0.8f)
                MonitorState.DEGRADED -> colors.warning.copy(alpha = 0.9f)
                MonitorState.DOWN -> colors.destructive.copy(alpha = 0.9f)
                MonitorState.PAUSED, MonitorState.UNKNOWN -> colors.mutedForeground.copy(alpha = 0.4f)
            }
            Box(Modifier.weight(1f).fillMaxHeight().clip(RoundedCornerShape(2.dp)).background(ink))
        }
    }
}

// ---- One monitor ----

@Composable
private fun MonitorScreen(detail: MonitorDetailView, intents: MonitoringIntents) {
    val monitor = detail.monitor
    RunovaScreen(monitor.name, subtitle = monitor.address, onBack = intents.close) {
        LazyColumn(
            Modifier.weight(1f),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item(key = "hero") { Hero(detail) }
            monitor.detail?.let { item(key = "problem") { Callout(it, monitor.state) } }
            detail.confirmingNote?.let { item(key = "confirming") { QuietNote(it, RunovaIcons.Clock) } }
            item(key = "stats") { StatGrid(detail.stats) }
            item(key = "checks") {
                Panel("Recent checks", monitor.checksLabel) {
                    CheckStrip(monitor.checks, monitor.checksLabel, Modifier.height(34.dp))
                    StripLegend()
                }
            }
            item(key = "chart") {
                Panel("Response time", "Each hour of the last day") {
                    val chart = detail.chart
                    when {
                        chart != null -> LatencyChart(chart)
                        detail.loading -> RunovaSkeleton(Modifier.fillMaxWidth().height(120.dp))
                        else -> RunovaText("No answers to chart yet.", style = RunovaType.small, color = RunovaTheme.colors.mutedForeground)
                    }
                }
            }
            item(key = "services") { ServicesPanel(detail) }
            if (detail.incidents.isNotEmpty() || !detail.loading) {
                item(key = "incidents") { IncidentsPanel(detail.incidents) }
            }
            if (detail.facts.isNotEmpty()) item(key = "facts") { FactsPanel(detail.facts) }
            item(key = "actions") { Actions(monitor, intents) }
        }
    }
}

@Composable
private fun Hero(detail: MonitorDetailView) {
    val colors = RunovaTheme.colors
    val monitor = detail.monitor
    Row(
        Modifier.fillMaxWidth().runovaGlass().padding(16.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        RunovaHeroIcon(stateIcon(monitor.state), if (monitor.state == MonitorState.UNKNOWN) BadgeTone.Primary else monitorTone(monitor.state))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            RunovaText(
                monitor.stateLabel,
                style = RunovaType.heading.copy(fontSize = 24.sp, lineHeight = 28.sp, fontWeight = FontWeight.Bold),
                color = if (monitor.state == MonitorState.UNKNOWN) colors.foreground else stateInk(monitor.state),
            )
            listOfNotNull(monitor.checkedLabel, monitor.nextLabel).takeIf { it.isNotEmpty() }?.let {
                RunovaText(it.joinToString(" · "), style = RunovaType.small, color = colors.mutedForeground)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(top = 4.dp)) {
                RunovaBadge(if (monitor.source == MonitorSource.CLOUD) "Runova Cloud" else "This computer", BadgeTone.Primary)
                monitor.version?.let { RunovaBadge(it) }
            }
        }
    }
}

@Composable
private fun StatGrid(stats: List<MonitorFactView>) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        stats.chunked(2).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                row.forEach { stat ->
                    Column(
                        Modifier.weight(1f).runovaGlass().padding(horizontal = 14.dp, vertical = 12.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        RunovaText(stat.label, style = RunovaType.small, color = RunovaTheme.colors.mutedForeground, maxLines = 1)
                        RunovaText(stat.value, style = RunovaType.heading.copy(fontSize = 22.sp, lineHeight = 26.sp, fontWeight = FontWeight.Bold), maxLines = 1)
                    }
                }
                if (row.size == 1) Spacer(Modifier.weight(1f))
            }
        }
    }
}

/** A titled glass card with a quiet line under its title. */
@Composable
private fun Panel(title: String, caption: String?, content: @Composable () -> Unit) {
    Column(
        Modifier.fillMaxWidth().runovaGlass().padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            RunovaText(title, style = RunovaType.title)
            caption?.let { RunovaText(it, style = RunovaType.small, color = RunovaTheme.colors.mutedForeground) }
        }
        content()
    }
}

@Composable
private fun StripLegend() {
    Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        LegendDot("Up", RunovaTheme.colors.success)
        LegendDot("Degraded", RunovaTheme.colors.warning)
        LegendDot("Down", RunovaTheme.colors.destructive)
    }
}

@Composable
private fun LegendDot(text: String, color: Color, dashed: Boolean = false) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(Modifier.width(if (dashed) 14.dp else 8.dp).height(if (dashed) 2.dp else 8.dp).clip(RoundedCornerShape(2.dp)).background(color))
        RunovaText(text, style = RunovaType.caption, color = RunovaTheme.colors.mutedForeground)
    }
}

@Composable
private fun LatencyChart(chart: MonitorChartView) {
    val colors = RunovaTheme.colors
    val line = colors.primary
    val peak = colors.warning
    val grow = rememberChartGrowth(chart)
    val count = chart.points.size
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        RunovaChartFrame(
            chart.yLabels,
            listOf(ChartTick(0f, chart.startLabel), ChartTick(1f, chart.endLabel)),
            "Response time over the last day: ${chart.lineLabel} and ${chart.peakLabel}.",
            plotHeight = 140.dp,
        ) { area ->
            val max = chart.max.toFloat().coerceAtLeast(1f)
            fun x(i: Int) = if (count <= 1) area.center.x else area.left + area.width * i / (count - 1)
            fun y(v: Double) = area.bottom - (v.toFloat() / max).coerceIn(0f, 1f) * area.height * grow
            fun trace(values: List<Double?>): Path? {
                val path = Path()
                var started = false
                values.forEachIndexed { i, v ->
                    if (v == null) return@forEachIndexed
                    if (started) path.lineTo(x(i), y(v)) else path.moveTo(x(i), y(v))
                    started = true
                }
                return path.takeIf { started }
            }
            // The wash under the typical line follows only the hours that answered.
            val firstAnswered = chart.points.indexOfFirst { it != null }
            val lastAnswered = chart.points.indexOfLast { it != null }
            if (lastAnswered > firstAnswered) {
                trace(chart.points)?.let { path ->
                    path.lineTo(x(lastAnswered), area.bottom)
                    path.lineTo(x(firstAnswered), area.bottom)
                    path.close()
                    drawPath(path, Brush.verticalGradient(listOf(line.copy(alpha = 0.28f), line.copy(alpha = 0f)), area.top, area.bottom))
                }
            }
            trace(chart.peaks)?.let {
                drawPath(it, peak.copy(alpha = 0.75f), style = Stroke(1.5.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round, pathEffect = dashes(5.dp, 4.dp)))
            }
            trace(chart.points)?.let {
                drawPath(it, line, style = Stroke(2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
            }
            // A lone hour is a dot, since a line needs two.
            chart.points.forEachIndexed { i, v ->
                val alone = v != null && chart.points.getOrNull(i - 1) == null && chart.points.getOrNull(i + 1) == null
                if (alone) drawCircle(line, 3.dp.toPx(), androidx.compose.ui.geometry.Offset(x(i), y(v!!)))
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            LegendDot(chart.lineLabel, line)
            LegendDot(chart.peakLabel, peak, dashed = true)
        }
    }
}

@Composable
private fun ServicesPanel(detail: MonitorDetailView) {
    val colors = RunovaTheme.colors
    Panel("Services", detail.monitor.servicesLabel) {
        when {
            detail.services.isNotEmpty() -> Column {
                detail.services.forEachIndexed { i, service ->
                    if (i > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(colors.foreground.copy(alpha = 0.06f)))
                    ServiceRow(service)
                }
            }
            detail.loading -> RunovaSkeleton(Modifier.fillMaxWidth())
            else -> RunovaText(detail.servicesNote ?: "The endpoint lists no checks of its own.", style = RunovaType.small, color = colors.mutedForeground)
        }
    }
}

@Composable
private fun ServiceRow(service: MonitorServiceView) {
    val colors = RunovaTheme.colors
    Column(Modifier.fillMaxWidth().padding(vertical = 9.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Box(Modifier.size(8.dp).clip(CircleShape).background(stateInk(service.state)))
            RunovaText(service.name, Modifier.weight(1f), RunovaType.mono.copy(fontSize = 12.sp), maxLines = 1)
            service.reading?.let { RunovaText(it, style = RunovaType.caption, color = colors.mutedForeground, maxLines = 1) }
            RunovaBadge(service.stateLabel, monitorTone(service.state))
        }
        service.message?.let {
            RunovaText(it, Modifier.padding(start = 18.dp), RunovaType.small, if (service.state == MonitorState.UP) colors.mutedForeground else stateInk(service.state))
        }
    }
}

@Composable
private fun IncidentsPanel(incidents: List<MonitorIncidentView>) {
    val colors = RunovaTheme.colors
    Panel("Incidents", if (incidents.isEmpty()) null else "Newest first") {
        if (incidents.isEmpty()) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                RunovaIcon(RunovaIcons.Success, size = 13.dp, color = colors.success)
                RunovaText("No incidents. It has stayed up.", style = RunovaType.small, color = colors.mutedForeground)
            }
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                incidents.forEach { incident ->
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        RunovaIconTile(stateIcon(incident.state), monitorTone(incident.state), size = 32.dp)
                        Column(Modifier.weight(1f)) {
                            RunovaText(incident.title, style = RunovaType.label, maxLines = 2)
                            RunovaText("${incident.whenLabel} · ${incident.lastedLabel}", style = RunovaType.caption, color = colors.mutedForeground)
                        }
                        if (incident.open) RunovaBadge("Open", BadgeTone.Danger, dot = true)
                    }
                }
            }
        }
    }
}

@Composable
private fun FactsPanel(facts: List<MonitorFactView>) {
    val colors = RunovaTheme.colors
    Panel("Details", null) {
        Column {
            facts.forEachIndexed { i, fact ->
                if (i > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(colors.foreground.copy(alpha = 0.06f)))
                Row(Modifier.fillMaxWidth().padding(vertical = 9.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    RunovaText(fact.label, style = RunovaType.small, color = colors.mutedForeground)
                    RunovaText(
                        fact.value,
                        Modifier.weight(1f),
                        RunovaType.small.copy(fontWeight = FontWeight.Medium),
                        align = androidx.compose.ui.text.style.TextAlign.End,
                    )
                }
            }
        }
    }
}

@Composable
private fun Actions(monitor: MonitorView, intents: MonitoringIntents) {
    if (!monitor.canCheck && !monitor.canPause) return
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 4.dp)) {
        if (monitor.canCheck) {
            RunovaButton("Check now", onClick = { intents.check(monitor.id) }, Modifier.weight(1f), icon = RunovaIcons.Refresh)
        }
        if (monitor.canPause) {
            RunovaButton(
                if (monitor.paused) "Resume" else "Pause",
                onClick = { intents.setPaused(monitor.id, monitor.source, !monitor.paused) },
                Modifier.weight(1f),
                kind = ButtonKind.Soft,
                icon = if (monitor.paused) RunovaIcons.Play else RunovaIcons.Stop,
            )
        }
    }
}
