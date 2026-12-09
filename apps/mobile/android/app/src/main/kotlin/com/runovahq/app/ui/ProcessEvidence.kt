package com.runovahq.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.runovahq.app.design.BadgeTone
import com.runovahq.app.design.RunovaBadge
import com.runovahq.app.design.RunovaCard
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaScreen
import com.runovahq.app.design.RunovaSectionTitle
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import uniffi.runova_ffi.ProcessEvidenceItemView
import uniffi.runova_ffi.ProcessEvidenceScreen
import uniffi.runova_ffi.ProcessLineView

/** What the suspicious processes screen asks the core for (T038). It only reads. */
data class ProcessEvidenceIntents(
    val open: (String) -> Unit = {},
    val close: () -> Unit = {},
)

private val Command = RunovaType.mono.copy(fontSize = 11.sp, lineHeight = 15.sp)
private val STEP = 12.dp

/** The suspicious processes screen over the server, or false when it is not open. */
@Composable
internal fun ProcessEvidenceOverlay(
    screen: ProcessEvidenceScreen?,
    error: String?,
    intents: ProcessEvidenceIntents,
): Boolean {
    screen ?: return false
    RunovaScreen("Suspicious processes", subtitle = screen.serverName, onBack = intents.close) {
        when {
            screen.loading -> LoadingRows()
            screen.problem != null -> ErrorText(screen.problem!!, Modifier.padding(16.dp))
            else -> LazyColumn(
                Modifier.weight(1f),
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                error?.let { item(key = "error") { ErrorText(it) } }
                screen.notice?.let { item(key = "notice") { Notice(it) } }
                screen.summary?.let { item(key = "summary") { Muted(it) } }
                screen.empty?.let { item(key = "empty") { Muted(it) } }
                items(screen.items, key = { "e/${it.id}" }) { EvidenceCard(it) }
                item(key = "readonly") { Muted(screen.readOnly) }
            }
        }
    }
    return true
}

@Composable
private fun Muted(text: String, modifier: Modifier = Modifier) {
    RunovaText(text, modifier, RunovaType.small, RunovaTheme.colors.mutedForeground)
}

@Composable
private fun Notice(text: String) {
    RunovaCard(Modifier.fillMaxWidth()) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            RunovaIcon(RunovaIcons.Warning, size = 14.dp, color = RunovaTheme.colors.warning)
            RunovaText(text, style = RunovaType.small)
        }
    }
}

@Composable
private fun Reasons(reasons: List<String>) {
    if (reasons.isEmpty()) return
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        reasons.forEach { RunovaBadge(it, BadgeTone.Danger) }
    }
}

/** One piece of open evidence and the process tree the core kept with it. */
@Composable
private fun EvidenceCard(item: ProcessEvidenceItemView) {
    RunovaCard(Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                RunovaIcon(RunovaIcons.Warning, size = 14.dp, color = RunovaTheme.colors.destructive)
                RunovaText(item.title, Modifier.weight(1f), RunovaType.labelStrong)
                item.running?.let { RunovaBadge(it, BadgeTone.Danger, dot = true) }
            }
            Muted(item.whereWhen)
            Reasons(item.reasons)
            if (item.lines.isNotEmpty()) {
                RunovaSectionTitle("Process tree", Modifier.padding(top = 4.dp))
                item.lines.forEach { TreeLine(it) }
            }
            item.treeNote?.let { Muted(it) }
        }
    }
}

/** One process, indented under its parent. The command line wraps and is never cut. */
@Composable
private fun TreeLine(line: ProcessLineView) {
    val colors = RunovaTheme.colors
    Column(
        Modifier.fillMaxWidth().padding(start = STEP * line.depth.toInt()),
        verticalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        RunovaText(
            line.name,
            style = RunovaType.labelStrong,
            color = if (line.flagged) colors.destructive else colors.foreground,
        )
        RunovaText(line.detail, style = RunovaType.caption, color = colors.mutedForeground)
        if (line.command.isNotEmpty()) {
            RunovaText(line.command, style = Command, color = colors.foreground.copy(alpha = 0.85f))
        }
        line.note?.let { RunovaText(it, style = RunovaType.caption, color = colors.mutedForeground) }
        Reasons(line.reasons)
        line.connections.forEach { RunovaText(it, style = Command, color = colors.mutedForeground) }
    }
}
