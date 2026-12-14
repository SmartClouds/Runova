package com.runovahq.mail.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.BadgeTone
import com.runovahq.app.design.RunovaChip
import com.runovahq.app.design.RunovaEmptyState
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaIsland
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import uniffi.runova_mail.Action
import uniffi.runova_mail.MailboxView
import uniffi.runova_mail.ReaderView
import uniffi.runova_mail.ThreadRef

/** A conversation, from its first letter to its last. */
@Composable
fun ReaderScreen(reader: ReaderView, box: MailboxView, isBeside: Boolean) {
    val core = LocalCore.current
    val at = ThreadRef(reader.account, reader.thread)
    val can = reader.can
    var sheet by remember { mutableStateOf<SortSheet?>(null) }
    val act = { action: Action -> core.act(action, listOf(at), null, null) }
    BackHandler { core.closeThread() }
    Column(Modifier.fillMaxSize()) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            RoundButton(if (isBeside) RunovaIcons.Close else RunovaIcons.Back, if (isBeside) "Close" else "Back") { core.closeThread() }
            Box(Modifier.weight(1f))
            for ((next, icon, label) in listOf(
                Triple(reader.newer, RunovaIcons.Up, "Newer conversation"),
                Triple(reader.older, RunovaIcons.Down, "Older conversation"),
            )) {
                RoundButton(icon, label, isPlain = true, isEnabled = next != null) {
                    next?.let { core.openThread(ThreadRef(reader.account, it)) }
                }
            }
            if (reader.letters.isNotEmpty()) {
                if (can.archive) RoundButton(RunovaIcons.Archive, "Archive", isPlain = true) { act(Action.ARCHIVE) }
                if (can.notSpam) RoundButton(RunovaIcons.Inbox, "Not spam", isPlain = true) { act(Action.NOT_SPAM) }
                if (can.restore) RoundButton(RunovaIcons.Undo, "Put it back", isPlain = true) { act(Action.RESTORE) }
                if (can.trash) RoundButton(RunovaIcons.Trash, "Move to the trash", isPlain = true) { act(Action.TRASH) }
                if (can.delete) RoundButton(RunovaIcons.Trash, "Delete for good", isPlain = true) { act(Action.DELETE) }
                RoundButton(RunovaIcons.More, "More", isPlain = true) { sheet = SortSheet.MORE }
            }
        }
        RunovaIsland(Modifier.weight(1f).padding(bottom = 6.dp)) {
            // Another conversation starts at its own top.
            key(reader.account, reader.thread) { Conversation(reader, Modifier.weight(1f)) }
            reader.answers?.let { letter ->
                AnswerBar(
                    reader.account,
                    letter,
                    Modifier.background(RunovaTheme.colors.background).padding(horizontal = 12.dp, vertical = 10.dp),
                )
            }
        }
    }
    val meant = Meant(listOf(at), reader.labels.map { it.id }.toSet(), isUnread = false, isStarred = reader.isStarred)
    SortSheets(sheet, meant, box, can, { sheet = it }, {})
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Conversation(reader: ReaderView, modifier: Modifier) {
    val core = LocalCore.current
    val problem = reader.problem
    if (problem != null && reader.letters.isEmpty()) {
        RunovaEmptyState(RunovaIcons.Warning, "It could not be opened", problem, modifier, BadgeTone.Warning)
        return
    }
    if (reader.isLoading && reader.letters.isEmpty()) {
        Column(modifier) { RowSkeletons(3) }
        return
    }
    Column(modifier.verticalScroll(rememberScrollState()).padding(bottom = 12.dp)) {
        Row(Modifier.padding(start = 18.dp, end = 8.dp, top = 12.dp), verticalAlignment = Alignment.Top) {
            RunovaText(
                reader.subject,
                Modifier.weight(1f).padding(top = 8.dp, bottom = 8.dp).semantics { heading() },
                style = RunovaType.heading,
            )
            if (reader.can.mark) {
                Star(reader.isStarred, {
                    val action = if (reader.isStarred) Action.UNSTAR else Action.STAR
                    core.act(action, listOf(ThreadRef(reader.account, reader.thread)), null, null)
                })
            }
        }
        if (reader.labels.isNotEmpty()) {
            FlowRow(
                Modifier.padding(start = 18.dp, end = 18.dp, bottom = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                for (label in reader.labels) {
                    LabelChip(label) {
                        core.closeThread()
                        core.openPlace(label.place)
                    }
                }
            }
        }
        if (reader.elsewhere > 0u) {
            val text = if (reader.elsewhere == 1u) "1 more is elsewhere" else "${reader.elsewhere} more are elsewhere"
            RunovaChip(text, core::showElsewhere, Modifier.padding(start = 12.dp, bottom = 6.dp), icon = RunovaIcons.History)
        }
        for (card in reader.letters) key(card.id) { LetterCard(reader.account, card, reader.can) }
    }
}
