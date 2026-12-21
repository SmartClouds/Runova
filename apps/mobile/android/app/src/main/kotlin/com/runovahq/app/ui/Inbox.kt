package com.runovahq.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.BadgeTone
import com.runovahq.app.design.RunovaChip
import com.runovahq.app.design.RunovaEmptyState
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIconTile
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaShape
import com.runovahq.app.design.RunovaSwipe
import com.runovahq.app.design.RunovaSwipeRow
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaToggle
import com.runovahq.app.design.RunovaScreen
import com.runovahq.app.design.RunovaType
import uniffi.runova_ffi.AppView
import uniffi.runova_ffi.NotificationDestination
import uniffi.runova_ffi.NotificationItemView
import uniffi.runova_ffi.NotificationsScreen
import uniffi.runova_ffi.ProjectSection
import uniffi.runova_ffi.notificationAction

data class NotificationIntents(
    val open: (Long) -> Unit = {},
    /** Marks one read where it is, for a swipe to the right. */
    val markRead: (Long) -> Unit = {},
    val dismissBanner: () -> Unit = {},
    val markAllRead: () -> Unit = {},
    val openSettings: () -> Unit = {},
    val closeSettings: () -> Unit = {},
    val setEnabled: (String, Boolean) -> Unit = { _, _ -> },
)

/** Which tab a notification opens, which depends on whether a computer is open. */
fun tabFor(destination: NotificationDestination, connected: Boolean): String = when (destination) {
    NotificationDestination.MONITORS -> if (connected) "monitoring" else "monitors"
    NotificationDestination.ACCOUNT -> if (connected) "notifications" else "account"
    NotificationDestination.INBOX -> if (connected) "notifications" else "inbox"
    NotificationDestination.DEPLOY -> if (connected) "deploy" else "inbox"
    NotificationDestination.BOARDS -> "boards"
    NotificationDestination.TEAMS -> if (connected) "teams" else "inbox"
    NotificationDestination.CLIS -> if (connected) projectTab(ProjectSection.CLIS) else "inbox"
    NotificationDestination.PIPELINES -> if (connected) projectTab(ProjectSection.PIPELINES) else "inbox"
    NotificationDestination.TASKS -> if (connected) projectTab(ProjectSection.TASKS) else "inbox"
}

/** What it is about, at a glance. */
private fun iconOf(destination: NotificationDestination): String = when (destination) {
    NotificationDestination.CLIS -> RunovaIcons.Terminal
    NotificationDestination.PIPELINES -> RunovaIcons.Pipelines
    NotificationDestination.TASKS -> RunovaIcons.DoneAll
    NotificationDestination.DEPLOY -> RunovaIcons.Deploy
    NotificationDestination.MONITORS -> RunovaIcons.Monitoring
    NotificationDestination.BOARDS -> RunovaIcons.Boards
    NotificationDestination.TEAMS -> RunovaIcons.Team
    NotificationDestination.ACCOUNT -> RunovaIcons.Account
    NotificationDestination.INBOX -> RunovaIcons.Notifications
}

private fun isConnected(view: AppView) = view.connection != null

@Composable
fun InboxTab(view: AppView, intents: NotificationIntents, onTab: (String) -> Unit, showTitle: Boolean = true) {
    val screen = view.notifications
    if (screen.settingsOpen) {
        NotificationSettings(screen, intents)
        return
    }
    if (showTitle) {
        RunovaScreen("Inbox") { InboxBody(view, intents, onTab) }
    } else {
        InboxBody(view, intents, onTab)
    }
}

/** Mark all read at the start and Settings at the end, on one row over the list. */
@Composable
private fun InboxToolbar(unread: UInt, intents: NotificationIntents) {
    Row(
        Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 14.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (unread > 0u) RunovaChip("Mark all read", intents.markAllRead, icon = RunovaIcons.DoneAll)
        Spacer(Modifier.weight(1f))
        RunovaChip("Settings", intents.openSettings, icon = RunovaIcons.Settings)
    }
}

@Composable
private fun InboxBody(view: AppView, intents: NotificationIntents, onTab: (String) -> Unit) {
    val screen = view.notifications
    val connected = isConnected(view)
    Column(Modifier.fillMaxSize()) {
        InboxToolbar(screen.unread, intents)
        when {
            screen.items.isEmpty() && screen.loading -> LoadingRows()
            screen.items.isEmpty() -> RunovaEmptyState(
                RunovaIcons.Notifications,
                "Nothing new",
                "What needs you shows up here.",
            )
            else -> LazyColumn(contentPadding = PaddingValues(bottom = 16.dp)) {
                items(screen.items, key = { it.id }) { item ->
                    NotificationRow(
                        item,
                        action = notificationAction(item.destination, connected),
                        onOpen = {
                            intents.open(item.id)
                            onTab(tabFor(item.destination, connected))
                        },
                        onRead = { intents.markRead(item.id) },
                    )
                }
            }
        }
    }
}

/**
 * One message. A swipe to the right marks it read where it is, and one to the left, or a tap,
 * goes where it is about. [action] says where, and is null when it goes nowhere from here.
 */
@Composable
private fun NotificationRow(item: NotificationItemView, action: String?, onOpen: () -> Unit, onRead: () -> Unit) {
    val colors = RunovaTheme.colors
    val toRight = if (item.read) null else RunovaSwipe(RunovaIcons.EnvelopeOpen, "Mark as read", colors.severityInfo, run = onRead)
    val toLeft = action?.let { RunovaSwipe(RunovaIcons.Forward, it, colors.primary, showLabel = true, run = onOpen) }
    val weight = if (item.read) FontWeight.Normal else FontWeight.SemiBold
    RunovaSwipeRow(toRight, toLeft) {
        Row(
            Modifier
                .fillMaxWidth()
                .clickable(role = Role.Button, onClick = onOpen)
                .semantics {
                    if (!item.read) stateDescription = "Unread"
                    customActions = listOfNotNull(toRight, toLeft).map { it.asAction() }
                }
                .padding(start = 6.dp, end = 16.dp, top = 12.dp, bottom = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(Modifier.padding(top = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.width(12.dp), contentAlignment = Alignment.Center) {
                    if (!item.read) Box(Modifier.size(7.dp).clip(CircleShape).background(colors.primary))
                }
                RunovaIconTile(iconOf(item.destination), if (item.read) BadgeTone.Neutral else BadgeTone.Primary)
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    RunovaText(
                        item.title,
                        Modifier.weight(1f),
                        style = RunovaType.label.copy(fontWeight = weight),
                        color = colors.foreground.copy(alpha = if (item.read) 0.8f else 1f),
                        maxLines = 2,
                    )
                    if (item.whenLabel.isNotEmpty()) {
                        RunovaText(
                            item.whenLabel,
                            Modifier.padding(top = 1.dp),
                            style = RunovaType.small.copy(fontWeight = weight),
                            color = if (item.read) colors.mutedForeground else colors.primary,
                            maxLines = 1,
                        )
                    }
                }
                if (item.body.isNotEmpty()) {
                    RunovaText(item.body, style = RunovaType.small, color = colors.mutedForeground, maxLines = 2)
                }
                if (action != null) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                        RunovaText(action, style = RunovaType.caption, color = colors.primary.copy(alpha = 0.9f), maxLines = 1)
                        RunovaIcon(RunovaIcons.Forward, size = 8.dp, color = colors.primary.copy(alpha = 0.9f))
                    }
                }
            }
        }
    }
    Box(Modifier.fillMaxWidth().padding(start = 76.dp).height(1.dp).background(colors.border.copy(alpha = 0.5f)))
}

@Composable
private fun NotificationSettings(screen: NotificationsScreen, intents: NotificationIntents) {
    RunovaScreen("Notifications", onBack = intents.closeSettings) {
        LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            items(screen.preferences, key = { it.category }) { preference ->
                Row(
                    Modifier.fillMaxWidth().padding(vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    RunovaText(preference.label, Modifier.weight(1f))
                    RunovaToggle(
                        preference.enabled,
                        { intents.setEnabled(preference.category, it) },
                        preference.label,
                    )
                }
            }
        }
    }
}

/** One that just arrived, over whatever is on screen. */
@Composable
fun NotificationBanner(item: NotificationItemView, connected: Boolean, intents: NotificationIntents, onTab: (String) -> Unit) {
    val colors = RunovaTheme.colors
    Box(Modifier.fillMaxWidth().padding(12.dp)) {
        Row(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(RunovaShape.lg))
                .background(colors.popover)
                .border(1.dp, colors.primary.copy(alpha = 0.35f), RoundedCornerShape(RunovaShape.lg))
                .clickable(role = Role.Button) {
                    intents.open(item.id)
                    onTab(tabFor(item.destination, connected))
                }
                .padding(start = 14.dp, top = 6.dp, bottom = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            RunovaIcon(RunovaIcons.Notifications, color = colors.primary)
            RunovaText(item.title, Modifier.weight(1f), maxLines = 2)
            Box(
                Modifier
                    .size(44.dp)
                    .clickable(role = Role.Button, onClick = intents.dismissBanner)
                    .semantics { contentDescription = "Dismiss" },
                contentAlignment = Alignment.Center,
            ) { RunovaIcon(RunovaIcons.Close, color = colors.mutedForeground) }
        }
    }
}
