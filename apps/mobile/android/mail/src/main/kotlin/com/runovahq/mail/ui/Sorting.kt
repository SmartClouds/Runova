package com.runovahq.mail.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import com.runovahq.app.design.RunovaIcons
import uniffi.runova_mail.Action
import uniffi.runova_mail.Can
import uniffi.runova_mail.LabelView
import uniffi.runova_mail.MailboxView
import uniffi.runova_mail.ThreadRef

/** Conversations something is done to, all of one account, and the labels that all of them have. */
class Meant(
    val threads: List<ThreadRef>,
    val labels: Set<String>,
    val isUnread: Boolean,
    val isStarred: Boolean,
) {
    val account get() = threads.first().account
}

/** Which sheet is open about the conversations that are meant. */
enum class SortSheet { MORE, MOVE, LABELS }

/**
 * Everything that can be done to conversations, as sheets: the ones that are selected, or the one that
 * is open. [onDone] follows what takes them away from where they are.
 */
@Composable
fun SortSheets(
    open: SortSheet?,
    meant: Meant?,
    box: MailboxView,
    can: Can,
    onOpen: (SortSheet?) -> Unit,
    onDone: () -> Unit,
    more: List<Pair<String, Pair<String, () -> Unit>>> = emptyList(),
) {
    val core = LocalCore.current
    var folder by remember { mutableStateOf<FolderWish?>(null) }
    var label by remember { mutableStateOf<LabelWish?>(null) }
    val act = { action: Action, to: String? ->
        onOpen(null)
        meant?.let { core.act(action, it.threads, to, null) }
        onDone()
    }
    // Folders and labels of one account mean nothing to the mail of another.
    val isOwn = meant != null && meant.threads.all { it.account == meant.account }
    MailSheet(meant.takeIf { open == SortSheet.MORE }, "What to do", { onOpen(null) }) { shown ->
        if (can.mark) {
            if (shown.isUnread) {
                SheetRow("Mark as read", { act(Action.READ, null) }, RunovaIcons.EnvelopeOpen)
            } else {
                SheetRow("Mark as unread", { act(Action.UNREAD, null) }, RunovaIcons.Envelope)
            }
            if (shown.isStarred) {
                SheetRow("Remove the star", { act(Action.UNSTAR, null) }, RunovaIcons.Star)
            } else {
                SheetRow("Star", { act(Action.STAR, null) }, RunovaIcons.Star)
            }
        }
        if (can.moveAway && isOwn) SheetRow("Move to a folder", { onOpen(SortSheet.MOVE) }, RunovaIcons.Folder)
        if (can.mark && isOwn) SheetRow("Labels", { onOpen(SortSheet.LABELS) }, RunovaIcons.Tag)
        for ((text, rest) in more) {
            SheetRow(
                text,
                {
                    onOpen(null)
                    rest.second()
                },
                rest.first,
            )
        }
        if (can.notSpam) SheetRow("Not spam", { act(Action.NOT_SPAM, null) }, RunovaIcons.Inbox)
        if (can.restore) SheetRow("Put it back", { act(Action.RESTORE, null) }, RunovaIcons.Undo)
        if (can.spam) SheetRow("Report as spam", { act(Action.SPAM, null) }, RunovaIcons.Ban, isDanger = true)
    }
    MailSheet(meant.takeIf { open == SortSheet.MOVE }, "Move to", { onOpen(null) }) { shown ->
        for (place in box.places.filter { it.moveTo != null && !it.isActive }) {
            SheetRow(place.title, { act(Action.MOVE, place.moveTo) }, iconOf(place.kind), indent = place.depth.toInt())
        }
        SheetRow("New folder", { folder = FolderWish(shown.account) }, RunovaIcons.Add)
    }
    MailSheet(meant.takeIf { open == SortSheet.LABELS }, "Labels", { onOpen(null) }) { shown ->
        for (one in box.labels) LabelChoice(one, shown)
        SheetRow("New label", { label = LabelWish(shown.account) }, RunovaIcons.Add)
    }
    FolderForm(folder) { folder = null }
    LabelForm(label) { label = null }
}

/** A tap puts the label on all of them, or takes it off, and the sheet stays open for the next one. */
@Composable
private fun LabelChoice(label: LabelView, meant: Meant) {
    val core = LocalCore.current
    val isOn = label.id in meant.labels
    SheetRow(
        label.name,
        { core.act(if (isOn) Action.UNLABEL else Action.LABEL, meant.threads, null, label.id) },
        isOn = isOn,
        lead = { LabelDot(label.color) },
    )
}
