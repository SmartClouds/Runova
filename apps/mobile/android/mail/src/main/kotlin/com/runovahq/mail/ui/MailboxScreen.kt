package com.runovahq.mail.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandHorizontally
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkHorizontally
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.ChipTone
import com.runovahq.app.design.RunovaAvatar
import com.runovahq.app.design.RunovaChip
import com.runovahq.app.design.RunovaEmptyState
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaIsland
import com.runovahq.app.design.RunovaSectionTitle
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import uniffi.runova_mail.AccountView
import uniffi.runova_mail.Action
import uniffi.runova_mail.MailView
import uniffi.runova_mail.MailboxView
import uniffi.runova_mail.PlaceKind
import uniffi.runova_mail.RowView
import uniffi.runova_mail.ThreadRef

/** The list of a place. [onMenu] is left out where the menu is always there. */
@Composable
fun MailboxScreen(
    view: MailView,
    box: MailboxView,
    list: LazyListState,
    onMenu: (() -> Unit)?,
    onAccounts: () -> Unit,
) {
    val core = LocalCore.current
    var chosen by remember(box.place) { mutableStateOf(emptySet<ThreadRef>()) }
    val selected = box.rows.filter { it.ref() in chosen }
    var sheet by remember { mutableStateOf<SortSheet?>(null) }
    val toggle = { row: RowView -> chosen = if (row.ref() in chosen) chosen - row.ref() else chosen + row.ref() }
    val clear = { chosen = emptySet() }
    BackHandler(selected.isNotEmpty(), clear)
    val account = view.accounts.firstOrNull { it.isActive }
    Column(Modifier.fillMaxSize()) {
        AnimatedContent(
            selected.size,
            contentKey = { it > 0 },
            transitionSpec = { fadeIn(tween(160)) togetherWith fadeOut(tween(120)) },
            label = "bar",
        ) { count ->
            if (count > 0) {
                SelectionBar(count, selected, box, clear) { sheet = SortSheet.MORE }
            } else {
                TitleBar(box, account, onMenu, onAccounts)
            }
        }
        RunovaIsland(Modifier.weight(1f).padding(bottom = 6.dp)) {
            Strips(box, account)
            Box(Modifier.weight(1f)) {
                PullToRefresh(box.isRefreshing, core::refresh, Modifier.fillMaxSize()) {
                    Rows(box, list, view.reader?.thread, chosen.takeIf { selected.isNotEmpty() }, toggle)
                }
                // Out of the way of what is said at the bottom.
                val lift by animateDpAsState(if (view.notice != null) 72.dp else 0.dp, label = "lift")
                WriteButton(
                    isWide = !list.canScrollBackward || !list.lastScrolledForward,
                    Modifier.align(Alignment.BottomEnd).offset { IntOffset(0, -lift.roundToPx()) }.padding(16.dp),
                )
            }
        }
    }
    SortSheets(sheet, meantBy(selected), box, box.can, { sheet = it }, clear)
}

fun meantBy(rows: List<RowView>): Meant? {
    if (rows.isEmpty()) return null
    val labels = rows.map { row -> row.labels.map { it.id }.toSet() }.reduce { all, next -> all intersect next }
    return Meant(rows.map { it.ref() }, labels, rows.any { it.isUnread }, rows.all { it.isStarred })
}

@Composable
private fun TitleBar(box: MailboxView, account: AccountView?, onMenu: (() -> Unit)?, onAccounts: () -> Unit) {
    val core = LocalCore.current
    Row(
        Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (onMenu != null) RoundButton(RunovaIcons.Menu, "Menu", onClick = onMenu) else Box(Modifier.size(10.dp))
        Column(Modifier.weight(1f).padding(horizontal = 8.dp)) {
            RunovaText(box.title, Modifier.semantics { heading() }, style = RunovaType.heading, maxLines = 1)
            if (account != null && box.kind != PlaceKind.INBOXES) {
                RunovaText(account.email, style = RunovaType.small, color = RunovaTheme.colors.mutedForeground, maxLines = 1)
            }
        }
        RoundButton(RunovaIcons.Search, "Search") { core.search("") }
        if (account != null) {
            Box(
                Modifier.size(48.dp).clip(CircleShape).clickable(role = Role.Button, onClick = onAccounts)
                    .semantics { contentDescription = "Accounts" },
                contentAlignment = Alignment.Center,
            ) { RunovaAvatar(account.initials, account.tone.toInt(), size = 34.dp) }
        }
    }
}

@Composable
private fun SelectionBar(count: Int, selected: List<RowView>, box: MailboxView, onClear: () -> Unit, onMore: () -> Unit) {
    val core = LocalCore.current
    val can = box.can
    val act = { action: Action ->
        core.act(action, selected.map { it.ref() }, null, null)
        onClear()
    }
    Row(
        Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RoundButton(RunovaIcons.Close, "Stop selecting", onClick = onClear)
        RunovaText(
            "$count selected",
            Modifier.weight(1f).padding(horizontal = 8.dp).semantics { liveRegion = LiveRegionMode.Polite },
            style = RunovaType.title,
            maxLines = 1,
        )
        if (can.notSpam) RoundButton(RunovaIcons.Inbox, "Not spam", isPlain = true) { act(Action.NOT_SPAM) }
        if (can.restore) RoundButton(RunovaIcons.Undo, "Put it back", isPlain = true) { act(Action.RESTORE) }
        if (can.archive) RoundButton(RunovaIcons.Archive, "Archive", isPlain = true) { act(Action.ARCHIVE) }
        if (can.trash) RoundButton(RunovaIcons.Trash, "Move to the trash", isPlain = true) { act(Action.TRASH) }
        if (can.delete) RoundButton(RunovaIcons.Trash, "Delete for good", isPlain = true) { act(Action.DELETE) }
        if (can.mark || can.moveAway) RoundButton(RunovaIcons.More, "More", isPlain = true, onClick = onMore)
    }
}

/** What the list has to say about itself, above the rows. */
@Composable
private fun ColumnScope.Strips(box: MailboxView, account: AccountView?) {
    val core = LocalCore.current
    val show = expandVertically() + fadeIn()
    val hide = shrinkVertically() + fadeOut()
    AnimatedVisibility(account?.isSignedOut == true, enter = show, exit = hide) {
        Strip(RunovaIcons.Lock, "You are signed out of ${account?.server}.", RunovaTheme.colors.warning) {
            RunovaChip("Sign in", { account?.let { core.signInAgain(it.id) } }, tone = ChipTone.Primary)
        }
    }
    AnimatedVisibility(box.isOffline && account?.isSignedOut != true, enter = show, exit = hide) {
        Strip(RunovaIcons.Cloud, "No connection to your mail server. This is what is on your phone.")
    }
    AnimatedVisibility(box.isCatchingUp && !box.isLoading && !box.isOffline, enter = show, exit = hide) {
        Strip(null, "Getting the rest of your mail…")
    }
}

@Composable
private fun Strip(
    icon: String?,
    text: String,
    color: androidx.compose.ui.graphics.Color = RunovaTheme.colors.mutedForeground,
    action: (@Composable () -> Unit)? = null,
) {
    Row(
        Modifier.fillMaxWidth().background(color.copy(alpha = 0.1f)).padding(horizontal = 16.dp, vertical = 9.dp)
            .semantics { liveRegion = LiveRegionMode.Polite },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (icon != null) RunovaIcon(icon, size = 13.dp, color = color) else Spinner(size = 14.dp, color = color)
        RunovaText(text, Modifier.weight(1f), style = RunovaType.small, color = RunovaTheme.colors.foreground.copy(alpha = 0.8f))
        action?.invoke()
    }
}

@Composable
private fun Rows(
    box: MailboxView,
    list: LazyListState,
    open: String?,
    chosen: Set<ThreadRef>?,
    onToggle: (RowView) -> Unit,
) {
    val core = LocalCore.current
    val times = LocalTimes.current
    if (box.isLoading) {
        RowSkeletons()
        return
    }
    // Before somebody gets to the end, what comes after it is there.
    val isNearEnd by remember(list) {
        derivedStateOf {
            val info = list.layoutInfo
            (info.visibleItemsInfo.lastOrNull()?.index ?: 0) >= info.totalItemsCount - 12
        }
    }
    LaunchedEffect(isNearEnd, box.hasMore, box.rows.size) { if (isNearEnd && box.hasMore) core.loadMore() }
    LazyColumn(Modifier.fillMaxSize(), list, contentPadding = PaddingValues(bottom = 88.dp)) {
        item("head") { Head(box) }
        if (box.rows.isEmpty()) item("empty") { Nothing(box, Modifier.animateItem()) }
        var group: String? = null
        for (row in box.rows) {
            val title = times.group(row.at)
            if (title != group && box.kind != PlaceKind.DRAFTS) {
                group = title
                item("group $title", contentType = "group") {
                    RunovaSectionTitle(
                        title,
                        Modifier.animateItem().padding(start = 16.dp, top = 12.dp, bottom = 4.dp).semantics { heading() },
                    )
                }
            }
            item("${row.account}/${row.thread}", contentType = "row") {
                val at = row.ref()
                val (right, left) = swipesOf(box.can, row.isUnread) { core.act(it, listOf(at), null, null) }
                MailRow(
                    row,
                    onOpen = {
                        val draft = row.draft
                        when {
                            chosen != null -> onToggle(row)
                            draft != null -> core.editDraft(row.account, draft)
                            else -> core.openThread(at)
                        }
                    },
                    Modifier.animateItem(),
                    isSelected = chosen != null && at in chosen,
                    isOpen = row.thread == open,
                    // A finger that selects does not mean to throw away.
                    toRight = right.takeIf { chosen == null },
                    toLeft = left.takeIf { chosen == null },
                    onSelect = { onToggle(row) },
                    onStar = if (box.can.mark) {
                        { core.act(if (row.isStarred) Action.UNSTAR else Action.STAR, listOf(at), null, null) }
                    } else {
                        null
                    },
                )
            }
        }
        if (box.hasMore) {
            item("more") {
                Box(Modifier.fillMaxWidth().padding(16.dp), contentAlignment = Alignment.Center) { Spinner() }
            }
        }
    }
}

/** What the list can be narrowed to, and how a folder is emptied. */
@Composable
private fun Head(box: MailboxView) {
    val core = LocalCore.current
    var isAsking by remember { mutableStateOf(false) }
    val asking = rememberAsking()
    val isAway = box.kind == PlaceKind.SPAM || box.kind == PlaceKind.TRASH
    if (isAway) {
        if (box.rows.isEmpty()) return
        Row(
            Modifier.fillMaxWidth().padding(start = 16.dp, end = 10.dp, top = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            RunovaText(
                asking.problem ?: "Mail is deleted from here after 30 days.",
                Modifier.weight(1f),
                style = RunovaType.small,
                color = if (asking.problem != null) RunovaTheme.colors.destructive else RunovaTheme.colors.mutedForeground,
            )
            RunovaChip(if (asking.isBusy) "Emptying…" else "Empty", { isAsking = true }, icon = RunovaIcons.Trash, tone = ChipTone.Danger)
        }
        MailDialog(
            box.takeIf { isAsking },
            title = { "Empty ${if (it.kind == PlaceKind.SPAM) "Spam" else "the trash"}?" },
            detail = { "Everything in it is deleted for good, also what is not on this phone." },
            action = "Delete it all",
            onDismiss = { isAsking = false },
        ) { shown ->
            val account = shown.rows.firstOrNull()?.account ?: return@MailDialog
            asking.ask { core.emptyFolder(account, if (shown.kind == PlaceKind.SPAM) "spam" else "trash") }
        }
    } else if (box.can.mark && (box.rows.isNotEmpty() || box.isUnreadOnly)) {
        Row(Modifier.padding(start = 14.dp, top = 10.dp)) {
            RunovaChip(
                "Unread",
                { core.showUnreadOnly(!box.isUnreadOnly) },
                Modifier.semantics { contentDescription = if (box.isUnreadOnly) "Show all mail" else "Show unread mail only" },
                icon = if (box.isUnreadOnly) RunovaIcons.Close else RunovaIcons.Filter,
                tone = if (box.isUnreadOnly) ChipTone.Primary else ChipTone.Soft,
            )
        }
    }
}

@Composable
private fun Nothing(box: MailboxView, modifier: Modifier) {
    val (title, detail) = when {
        box.isUnreadOnly -> "Everything is read" to "Nothing here waits for you."
        else -> when (box.kind) {
            PlaceKind.INBOX, PlaceKind.INBOXES -> "Your inbox is empty" to "New mail appears here by itself."
            PlaceKind.STARRED -> "No starred mail" to "Star what you want to come back to."
            PlaceKind.DRAFTS -> "No drafts" to "What you start writing is kept here until you send it."
            PlaceKind.SENT -> "Nothing sent yet" to "What you send appears here."
            PlaceKind.ARCHIVE -> "Nothing archived" to "Archive what you are done with, and it stays findable."
            PlaceKind.SPAM -> "No spam" to "Mail that looks like spam goes here."
            PlaceKind.TRASH -> "The trash is empty" to "What you throw away stays here for 30 days."
            PlaceKind.ALL -> "No mail yet" to "Everything you get and send appears here."
            PlaceKind.FOLDER, PlaceKind.LABEL -> "Nothing here yet" to "Open a conversation and move it here to sort it."
        }
    }
    RunovaEmptyState(if (box.isUnreadOnly) RunovaIcons.DoneAll else iconOf(box.kind), title, detail, modifier)
}

/** Starts a letter. It folds to its sign while somebody reads on. */
@Composable
private fun WriteButton(isWide: Boolean, modifier: Modifier) {
    val core = LocalCore.current
    val colors = RunovaTheme.colors
    Row(
        modifier.shadow(10.dp, CircleShape, ambientColor = colors.primary, spotColor = colors.primary)
            .clip(CircleShape).background(colors.primary)
            .clickable(role = Role.Button) { core.write(emptyList(), "", "") }
            .semantics { contentDescription = "Write" }
            .height(54.dp).padding(horizontal = 19.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RunovaIcon(RunovaIcons.Edit, size = 16.dp, color = colors.primaryForeground)
        AnimatedVisibility(isWide, enter = expandHorizontally() + fadeIn(), exit = shrinkHorizontally() + fadeOut()) {
            RunovaText("Write", Modifier.padding(start = 10.dp), RunovaType.title, colors.primaryForeground, maxLines = 1)
        }
    }
}
