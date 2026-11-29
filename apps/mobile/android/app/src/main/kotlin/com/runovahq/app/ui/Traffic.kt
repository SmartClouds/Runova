package com.runovahq.app.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.ButtonKind
import com.runovahq.app.design.ChartTick
import com.runovahq.app.design.RunovaChartFrame
import com.runovahq.app.design.dashes
import com.runovahq.app.design.rememberChartGrowth
import com.runovahq.app.design.ChipTone
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaCard
import com.runovahq.app.design.RunovaChip
import com.runovahq.app.design.RunovaEmptyState
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaScreen
import com.runovahq.app.design.RunovaShape
import com.runovahq.app.design.RunovaSectionTitle
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import uniffi.runova_ffi.TrafficAttackView
import uniffi.runova_ffi.TrafficBlockedItemView
import uniffi.runova_ffi.TrafficBreakdownView
import uniffi.runova_ffi.TrafficChartView
import uniffi.runova_ffi.TrafficDimensionView
import uniffi.runova_ffi.TrafficKpiView
import uniffi.runova_ffi.TrafficRange
import uniffi.runova_ffi.TrafficRowView
import uniffi.runova_ffi.TrafficScreen
import uniffi.runova_ffi.TrafficSettingsView
import uniffi.runova_ffi.TrafficTab
import uniffi.runova_ffi.TrafficTone
import uniffi.runova_ffi.TrafficTrend

/** What the traffic screens ask the core for (E111). */
data class TrafficIntents(
    val open: () -> Unit = {},
    val close: () -> Unit = {},
    val setTab: (TrafficTab) -> Unit = {},
    val setRange: (TrafficRange) -> Unit = {},
    val setSite: (String?) -> Unit = {},
    val setGranularity: (String) -> Unit = {},
    val block: (Long) -> Unit = {},
    val unblock: (Long) -> Unit = {},
    val openSettings: () -> Unit = {},
    val closeSettings: () -> Unit = {},
    val setStatistics: (Boolean) -> Unit = {},
    val setCountries: (Boolean) -> Unit = {},
    val setHourly: (UInt) -> Unit = {},
    val setDaily: (UInt) -> Unit = {},
    val setDetection: (Boolean) -> Unit = {},
    val saveSettings: () -> Unit = {},
    val openDimension: (String) -> Unit = {},
    val moreDimension: () -> Unit = {},
    val closeDimension: () -> Unit = {},
    val openAttack: (Long) -> Unit = {},
    val closeAttack: () -> Unit = {},
)

private val TABS = listOf(TrafficTab.OVERVIEW to "Overview", TrafficTab.ATTACKS to "Attacks", TrafficTab.BLOCKED to "Blocked")

/** The palette's own colours for the charts, so both themes read. */
@Composable
private fun visitorsColor() = RunovaTheme.colors.primary

@Composable
private fun pageViewsColor() = RunovaTheme.colors.severityInfo

@Composable
private fun sliceColors(): List<Color> {
    val c = RunovaTheme.colors
    return listOf(c.primary, c.severityInfo, c.warning, c.success, c.severityHigh, c.mutedForeground)
}

/** The traffic screens over the server, or false when none is open. */
@Composable
internal fun TrafficOverlay(traffic: TrafficScreen?, error: String?, intents: TrafficIntents): Boolean {
    traffic ?: return false
    val dimension = traffic.dimension
    val settings = traffic.settings
    when {
        dimension != null -> DimensionScreen(dimension, intents)
        settings != null -> SettingsScreen(settings, traffic.serverName, intents)
        else -> Box(Modifier.fillMaxSize()) {
            TrafficMain(traffic, error, intents)
            traffic.attack?.let { AttackSheet(it, intents) }
        }
    }
    return true
}

@Composable
private fun TrafficMain(traffic: TrafficScreen, error: String?, intents: TrafficIntents) {
    RunovaScreen(
        "Traffic",
        subtitle = traffic.serverName,
        onBack = intents.close,
        trailing = if (traffic.canAdmin) {
            { RunovaChip("Settings", intents.openSettings, Modifier.padding(end = 8.dp), icon = RunovaIcons.Settings) }
        } else {
            null
        },
    ) {
        LazyColumn(
            Modifier.weight(1f),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item(key = "tabs") { ChoiceChips(TABS, traffic.tab) { intents.setTab(it) } }
            if (traffic.sites.size > 1) {
                item(key = "sites") {
                    ChoiceChips(traffic.sites.map { it.id to it.label }, traffic.siteId) { intents.setSite(it) }
                }
            }
            when (traffic.tab) {
                TrafficTab.OVERVIEW -> overview(traffic, intents)
                TrafficTab.ATTACKS -> attacks(traffic, intents)
                TrafficTab.BLOCKED -> blocked(traffic, intents)
            }
        }
        error?.let { ErrorText(it, Modifier.padding(16.dp)) }
    }
}

private fun LazyListScope.overview(traffic: TrafficScreen, intents: TrafficIntents) {
    item(key = "ranges") {
        ChoiceChips(traffic.ranges.map { it.range to it.label }, traffic.range) { intents.setRange(it) }
    }
    val buckets = traffic.granularities.filter { it.enabled }
    if (buckets.size > 1) {
        item(key = "buckets") {
            ChoiceChips(buckets.map { it.value to it.label }, buckets.firstOrNull { it.selected }?.value ?: "") {
                intents.setGranularity(it)
            }
        }
    }
    when {
        traffic.loading -> item(key = "loading") { LoadingRows() }
        traffic.problem != null -> item(key = "problem") { ErrorText(traffic.problem!!) }
        traffic.off != null -> item(key = "off") { OffCard(traffic.off!!, traffic.canAdmin, intents) }
        else -> {
            val dim = if (traffic.refreshing) 0.55f else 1f
            traffic.empty?.let { item(key = "empty") { Muted(it) } }
            items(traffic.kpis.chunked(2), key = { "k/${it.first().label}" }) { pair ->
                Row(Modifier.fillMaxWidth().alpha(dim), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    pair.forEach { KpiTile(it, Modifier.weight(1f)) }
                    if (pair.size == 1) Box(Modifier.weight(1f))
                }
            }
            traffic.chart?.let { chart -> item(key = "chart") { ChartCard(chart, Modifier.alpha(dim)) } }
            traffic.devices?.let { devices -> item(key = "devices") { DevicesCard(devices, intents) } }
            traffic.countries?.let { countries ->
                item(key = "countries") { BreakdownCard(countries, intents, traffic.countrySources) }
            }
            items(traffic.breakdowns, key = { "b/${it.dimension}" }) { BreakdownCard(it, intents) }
        }
    }
}

@Composable
private fun Muted(text: String, modifier: Modifier = Modifier) {
    RunovaText(text, modifier, RunovaType.small, RunovaTheme.colors.mutedForeground)
}

@Composable
private fun OffCard(text: String, canAdmin: Boolean, intents: TrafficIntents) {
    RunovaCard(Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            RunovaText("Traffic statistics are off", style = RunovaType.title)
            Muted(text)
            if (canAdmin) RunovaButton("Settings", intents.openSettings, icon = RunovaIcons.Settings)
        }
    }
}

@Composable
private fun toneColor(tone: TrafficTone): Color = when (tone) {
    TrafficTone.GOOD -> RunovaTheme.colors.success
    TrafficTone.BAD -> RunovaTheme.colors.destructive
    TrafficTone.NEUTRAL -> RunovaTheme.colors.mutedForeground
}

private fun arrow(trend: TrafficTrend) = when (trend) {
    TrafficTrend.UP -> "↑ "
    TrafficTrend.DOWN -> "↓ "
    TrafficTrend.FLAT -> ""
}

@Composable
private fun KpiTile(kpi: TrafficKpiView, modifier: Modifier = Modifier) {
    val change = kpi.change
    val spoken = listOfNotNull(kpi.label, kpi.prefix, kpi.value, change?.text).joinToString(" ")
    RunovaCard(modifier.semantics(mergeDescendants = true) { contentDescription = spoken }, padding = PaddingValues(12.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Muted(kpi.label)
            Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                kpi.prefix?.let { Muted(it, Modifier.padding(bottom = 2.dp)) }
                RunovaText(kpi.value, style = RunovaType.heading)
            }
            change?.let {
                RunovaText(arrow(it.trend) + it.text, style = RunovaType.caption, color = toneColor(it.tone))
            }
        }
    }
}

@Composable
private fun Legend(color: Color, label: String, dashed: Boolean = false) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Canvas(Modifier.size(width = 16.dp, height = 8.dp)) {
            drawLine(
                color,
                Offset(0f, size.height / 2),
                Offset(size.width, size.height / 2),
                strokeWidth = 2.dp.toPx(),
                pathEffect = if (dashed) PathEffect.dashPathEffect(floatArrayOf(6f, 4f)) else null,
            )
        }
        Muted(label)
    }
}

/** Visitors and page views, the period before dashed; a finger on it reads a point out. */
@Composable
private fun ChartCard(chart: TrafficChartView, modifier: Modifier = Modifier) {
    val visitors = visitorsColor()
    val pageViews = pageViewsColor()
    val ring = RunovaTheme.colors.background
    val highlight = RunovaTheme.colors.foreground.copy(alpha = 0.4f)
    var picked by remember(chart) { mutableStateOf<Int?>(null) }
    val grow = rememberChartGrowth(chart)
    val count = chart.points.size
    val ticks = if (count == 0) {
        emptyList()
    } else {
        listOf(0, count / 2, count - 1).distinct().map {
            ChartTick(if (count <= 1) 0.5f else it.toFloat() / (count - 1), chart.points[it].axis)
        }
    }
    RunovaCard(modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            RunovaText("Visitors and page views", style = RunovaType.title)
            val point = picked?.let { chart.points.getOrNull(it) }
            Column(Modifier.height(36.dp)) {
                if (point != null) {
                    RunovaText(point.readout, style = RunovaType.labelStrong, maxLines = 1)
                    point.previousReadout?.let { Muted(it) }
                } else {
                    Muted("Touch the chart to read a point.")
                }
            }
            RunovaChartFrame(
                chart.yLabels,
                ticks,
                "Chart of visitors and page views. Touch to read a point.",
                onPick = { share -> picked = if (count <= 1) 0 else Math.round(share * (count - 1)).coerceIn(0, count - 1) },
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
                fun line(values: List<Double?>, color: Color, dashed: Boolean) {
                    val path = trace(values) ?: return
                    drawPath(
                        path,
                        color.copy(alpha = if (dashed) 0.5f else 1f),
                        style = Stroke(
                            width = if (dashed) 1.5.dp.toPx() else 2.dp.toPx(),
                            cap = StrokeCap.Round,
                            join = StrokeJoin.Round,
                            pathEffect = if (dashed) dashes(5.dp, 4.dp) else null,
                        ),
                    )
                }
                fun wash(values: List<Double>, color: Color) {
                    if (count < 2) return
                    val path = trace(values) ?: return
                    path.lineTo(x(count - 1), area.bottom)
                    path.lineTo(x(0), area.bottom)
                    path.close()
                    drawPath(path, Brush.verticalGradient(listOf(color.copy(alpha = 0.22f), color.copy(alpha = 0f)), area.top, area.bottom))
                }
                wash(chart.points.map { it.pageViews }, pageViews)
                wash(chart.points.map { it.visitors }, visitors)
                line(chart.points.map { it.previousPageViews }, pageViews, true)
                line(chart.points.map { it.previousVisitors }, visitors, true)
                line(chart.points.map { it.pageViews }, pageViews, false)
                line(chart.points.map { it.visitors }, visitors, false)
                picked?.let { i ->
                    drawLine(highlight, Offset(x(i), area.top), Offset(x(i), area.bottom), 1.dp.toPx(), pathEffect = dashes())
                    val p = chart.points[i]
                    listOf(p.pageViews to pageViews, p.visitors to visitors).forEach { (v, color) ->
                        drawCircle(ring, 6.dp.toPx(), Offset(x(i), y(v)))
                        drawCircle(color, 4.dp.toPx(), Offset(x(i), y(v)))
                    }
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                Legend(visitors, "Visitors")
                Legend(pageViews, "Page views")
                Legend(RunovaTheme.colors.mutedForeground, "Period before", dashed = true)
            }
        }
    }
}

@Composable
private fun ShareRow(row: TrafficRowView) {
    val bar = RunovaTheme.colors.primary.copy(alpha = 0.12f)
    Box(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(8.dp))
            .semantics(mergeDescendants = true) { contentDescription = "${row.label}, ${row.value}, ${row.shareLabel}" },
    ) {
        Box(Modifier.matchParentSize()) {
            Box(Modifier.fillMaxHeight().fillMaxWidth(row.share.coerceIn(0f, 1f)).clip(RoundedCornerShape(8.dp)).background(bar))
        }
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            row.flag?.let { RunovaText(it, style = RunovaType.label) }
            RunovaText(row.label, Modifier.weight(1f), RunovaType.label, maxLines = 1)
            RunovaText(row.value, style = RunovaType.label)
            RunovaText(row.shareLabel, Modifier.width(44.dp), RunovaType.small, RunovaTheme.colors.mutedForeground)
        }
    }
}

@Composable
private fun BreakdownCard(breakdown: TrafficBreakdownView, intents: TrafficIntents, note: String? = null) {
    RunovaCard(Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    RunovaText(breakdown.title, style = RunovaType.title)
                    Muted(breakdown.unit)
                }
                if (breakdown.rows.isNotEmpty()) {
                    RunovaChip(
                        "See all",
                        { intents.openDimension(breakdown.dimension) },
                        Modifier.semantics { contentDescription = "See all ${breakdown.title.lowercase()}" },
                    )
                }
            }
            if (breakdown.rows.isEmpty()) Muted("Nothing in this range.")
            breakdown.rows.forEach { ShareRow(it) }
            note?.let { Muted(it) }
        }
    }
}

/** Devices as a ring, with the same shares beside it. */
@Composable
private fun DevicesCard(devices: TrafficBreakdownView, intents: TrafficIntents) {
    val colors = sliceColors()
    val track = RunovaTheme.colors.muted
    val grow = rememberChartGrowth(devices)
    RunovaCard(Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            RunovaText(devices.title, style = RunovaType.title)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                Box(Modifier.size(108.dp), contentAlignment = Alignment.Center) {
                    Canvas(Modifier.size(108.dp).semantics { contentDescription = "Devices" }) {
                        val stroke = 12.dp.toPx()
                        val inset = stroke / 2
                        val arc = Size(size.width - stroke, size.height - stroke)
                        drawArc(track, 0f, 360f, false, Offset(inset, inset), arc, style = Stroke(stroke))
                        val gap = if (devices.rows.count { it.share > 0f } > 1) 3f else 0f
                        var start = -90f
                        devices.rows.forEachIndexed { i, row ->
                            val sweep = 360f * row.share.coerceIn(0f, 1f) * grow
                            if (sweep > gap) {
                                drawArc(
                                    colors[i % colors.size],
                                    start + gap / 2,
                                    sweep - gap,
                                    false,
                                    Offset(inset, inset),
                                    arc,
                                    style = Stroke(stroke),
                                )
                            }
                            start += sweep
                        }
                    }
                    devices.rows.firstOrNull()?.let { top ->
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            RunovaText(top.shareLabel, style = RunovaType.title)
                            RunovaText(top.label, style = RunovaType.caption, color = RunovaTheme.colors.mutedForeground, maxLines = 1)
                        }
                    }
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    devices.rows.forEachIndexed { i, row ->
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Box(Modifier.size(10.dp).clip(CircleShape).background(colors[i % colors.size]))
                            RunovaText(row.label, Modifier.weight(1f), RunovaType.label)
                            RunovaText(row.shareLabel, style = RunovaType.small, color = RunovaTheme.colors.mutedForeground)
                        }
                    }
                    if (devices.rows.isEmpty()) Muted("Nothing in this range.")
                }
            }
        }
    }
}

private fun LazyListScope.attacks(traffic: TrafficScreen, intents: TrafficIntents) {
    val attacks = traffic.attacks
    when {
        attacks.loading && attacks.items.isEmpty() -> item(key = "a/loading") { LoadingRows() }
        attacks.problem != null -> item(key = "a/problem") { ErrorText(attacks.problem!!) }
        else -> {
            item(key = "a/summary") { Muted(attacks.summary) }
            items(attacks.items, key = { "a/${it.id}" }) { AttackCard(it, intents) }
        }
    }
}

@Composable
private fun AttackCard(attack: TrafficAttackView, intents: TrafficIntents) {
    RunovaCard(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(RunovaShape.lg + 2.dp))
            .clickable(role = Role.Button) { intents.openAttack(attack.id) }
            .semantics { contentDescription = "Show details for ${attack.address}" },
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                attack.flag?.let { RunovaText(it, style = RunovaType.title) }
                Column(Modifier.weight(1f)) {
                    RunovaText(attack.address, style = RunovaType.labelStrong, maxLines = 1)
                    Muted(listOfNotNull(attack.kindLabel, attack.country, attack.site).joinToString(" · "))
                }
                when {
                    attack.blocked -> RunovaText("Blocked", style = RunovaType.caption, color = RunovaTheme.colors.success)
                    attack.canBlock -> RunovaChip(
                        "Block",
                        { intents.block(attack.id) },
                        Modifier.semantics { contentDescription = "Block ${attack.address}" },
                        icon = RunovaIcons.Shield,
                        tone = ChipTone.Danger,
                    )
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Muted("${attack.countLabel}, last ${attack.whenLabel}", Modifier.weight(1f))
                RunovaText("Details", style = RunovaType.caption, color = RunovaTheme.colors.primary)
                RunovaIcon(RunovaIcons.Right, size = 11.dp, color = RunovaTheme.colors.primary)
            }
            attack.paths.forEach {
                RunovaText(it, style = RunovaType.mono, color = RunovaTheme.colors.mutedForeground, maxLines = 1)
            }
        }
    }
}

private fun LazyListScope.blocked(traffic: TrafficScreen, intents: TrafficIntents) {
    val list = traffic.blocked
    when {
        list.loading && list.items.isEmpty() -> item(key = "b/loading") { LoadingRows() }
        list.problem != null -> item(key = "b/problem") { ErrorText(list.problem!!) }
        list.items.isEmpty() -> item(key = "b/none") { Muted("No address is blocked.") }
        else -> items(list.items, key = { "b/${it.id}" }) { BlockedRow(it, intents) }
    }
}

@Composable
private fun BlockedRow(item: TrafficBlockedItemView, intents: TrafficIntents) {
    RunovaCard(Modifier.fillMaxWidth()) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                RunovaText(item.network, style = RunovaType.labelStrong)
                if (item.reason.isNotEmpty()) RunovaText(item.reason, style = RunovaType.small)
                Muted(item.detail)
            }
            if (item.canUnblock) {
                RunovaChip(
                    "Unblock",
                    { intents.unblock(item.id) },
                    Modifier.semantics { contentDescription = "Unblock ${item.network}" },
                )
            }
        }
    }
}

private fun daysLabel(days: UInt) = when {
    days >= 365u && days % 365u == 0u -> if (days == 365u) "1 year" else "${days / 365u} years"
    else -> "$days days"
}

@Composable
private fun SettingsScreen(settings: TrafficSettingsView, server: String, intents: TrafficIntents) {
    FormScreen("Traffic settings", server, intents.closeSettings) {
        if (settings.loading) {
            LoadingRows()
            return@FormScreen
        }
        val editable = !settings.saving
        SwitchRow(
            "Statistics",
            "Read the access logs nginx writes for each website.",
            RunovaIcons.Globe,
            settings.statistics,
            editable,
            intents.setStatistics,
        )
        SwitchRow(
            "Countries",
            "Place visitors by country, from Cloudflare or the DB-IP database.",
            RunovaIcons.Globe,
            settings.countries,
            editable,
            intents.setCountries,
        )
        Field("Keep hourly figures for") {
            ChoiceChips(settings.hourlyChoices.map { it to daysLabel(it) }, settings.hourlyDays, editable) { intents.setHourly(it) }
        }
        Field("Keep daily figures for") {
            ChoiceChips(settings.dailyChoices.map { it to daysLabel(it) }, settings.dailyDays, editable) { intents.setDaily(it) }
        }
        SwitchRow(
            "Attack detection",
            "Watch the same lines for scans, password guessing, floods and injection probes.",
            RunovaIcons.Shield,
            settings.detection,
            editable,
            intents.setDetection,
        )
        Muted(settings.autoBlock)
        Muted(settings.storage)
        settings.problem?.let { ErrorText(it) }
        RunovaButton(
            if (settings.saving) "Saving" else "Save",
            intents.saveSettings,
            Modifier.fillMaxWidth(),
            enabled = settings.dirty && editable,
        )
        RunovaButton("Cancel", intents.closeSettings, Modifier.fillMaxWidth(), kind = ButtonKind.Ghost)
    }
}

@Composable
private fun DimensionScreen(dimension: TrafficDimensionView, intents: TrafficIntents) {
    RunovaScreen(dimension.title, subtitle = dimension.totalLabel.ifEmpty { null }, onBack = intents.closeDimension) {
        LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            items(dimension.rows.withIndex().toList(), key = { "d/${it.index}" }) { ShareRow(it.value) }
            dimension.problem?.let { item(key = "d/problem") { ErrorText(it) } }
            when {
                dimension.loading -> item(key = "d/loading") { LoadingRows() }
                dimension.rows.isEmpty() -> item(key = "d/none") {
                    RunovaEmptyState(RunovaIcons.Search, "Nothing in this range.", "")
                }
                dimension.canLoadMore -> item(key = "d/more") {
                    RunovaButton("Show more", intents.moreDimension, Modifier.fillMaxWidth(), kind = ButtonKind.Soft)
                }
            }
        }
    }
}

/** The way into a server's traffic, on its overview. */
@Composable
internal fun TrafficEntry(onOpen: () -> Unit) {
    Column {
        RunovaSectionTitle("Websites", Modifier.padding(top = 14.dp, bottom = 4.dp))
        com.runovahq.app.design.RunovaListRow(
            title = "Traffic and attacks",
            detail = "Visitors, countries and attacks on the sites",
            icon = RunovaIcons.Globe,
            onClick = onOpen,
        )
    }
}
