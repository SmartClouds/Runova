package com.runovahq.app.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalAccessibilityManager
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.CustomAccessibilityAction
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
import kotlinx.coroutines.delay
import uniffi.runova_ffi.notificationAction

data class NotificationIntents(
    /** Marks one read and goes where it is about, if anywhere. */
    val open: (Long) -> Unit = {},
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
                    )
                }
            }
        }
    }
}

/**
 * One message. A tap marks it read and goes where it is about. [action] says where, and is null
 * when it goes nowhere from here, so the tap only marks it read.
 */
@Composable
private fun NotificationRow(item: NotificationItemView, action: String?, onOpen: () -> Unit) {
    val colors = RunovaTheme.colors
    val weight = if (item.read) FontWeight.Normal else FontWeight.SemiBold
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = onOpen)
            .semantics { if (!item.read) stateDescription = "Unread" }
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

/** How long a banner stays before it goes by itself, unless a screen reader asks for longer. */
const val BANNER_SHOWN_MS = 6_000L

/** How far up a banner is pushed before letting go puts it away. */
private val BANNER_FLICK = 36.dp

/**
 * The one that just arrived, sliding down over whatever is on screen and back up when it goes.
 * It keeps the last one drawn while it slides away, since the core has already let go of it.
 */
@Composable
fun NotificationBannerHost(
    banner: NotificationItemView?,
    connected: Boolean,
    intents: NotificationIntents,
    onTab: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    var last by remember { mutableStateOf(banner) }
    if (banner != null) last = banner
    AnimatedVisibility(
        visible = banner != null,
        modifier = modifier,
        enter = slideInVertically(spring(dampingRatio = 0.8f, stiffness = Spring.StiffnessMediumLow)) { -it } + fadeIn(),
        exit = slideOutVertically(tween(220)) { -it } + fadeOut(tween(220)),
    ) {
        last?.let { NotificationBanner(it, connected, intents, onTab) }
    }
}

/**
 * One that just arrived: what it is about, what happened, and where a tap takes you. It goes by
 * itself after [BANNER_SHOWN_MS] (held while a finger is on it), or when pushed back up.
 */
@Composable
fun NotificationBanner(item: NotificationItemView, connected: Boolean, intents: NotificationIntents, onTab: (String) -> Unit) {
    val colors = RunovaTheme.colors
    val shape = RoundedCornerShape(RunovaShape.island)
    val action = notificationAction(item.destination, connected)
    val flick = with(LocalDensity.current) { BANNER_FLICK.toPx() }
    val timeout = LocalAccessibilityManager.current
        ?.calculateRecommendedTimeoutMillis(BANNER_SHOWN_MS, containsIcons = true, containsText = true, containsControls = true)
        ?: BANNER_SHOWN_MS
    var held by remember { mutableStateOf(false) }
    var lift by remember(item.id) { mutableFloatStateOf(0f) }
    val shownLift by animateFloatAsState(lift, label = "banner lift")
    LaunchedEffect(item.id, held) {
        if (!held && timeout != Long.MAX_VALUE) {
            delay(timeout)
            intents.dismissBanner()
        }
    }
    val open = {
        intents.open(item.id)
        onTab(tabFor(item.destination, connected))
    }
    Box(
        Modifier
            .fillMaxWidth()
            // Outside the layer that moves, so the finger is measured against the screen.
            .draggable(
                rememberDraggableState { delta -> lift = (lift + delta).coerceAtMost(flick / 3) },
                Orientation.Vertical,
                onDragStarted = { held = true },
                onDragStopped = {
                    held = false
                    if (lift < -flick) intents.dismissBanner() else lift = 0f
                },
            )
            .graphicsLayer {
                translationY = shownLift
                alpha = 1f - (-shownLift / (flick * 3)).coerceIn(0f, 0.6f)
            }
            .padding(horizontal = 10.dp, vertical = 8.dp),
    ) {
        Row(
            Modifier
                .fillMaxWidth()
                .shadow(20.dp, shape, ambientColor = Color.Black, spotColor = Color.Black)
                .clip(shape)
                .background(colors.popover)
                .border(1.dp, colors.foreground.copy(alpha = 0.09f), shape)
                .clickable(role = Role.Button, onClick = open)
                .semantics(mergeDescendants = true) {
                    customActions = listOf(CustomAccessibilityAction("Dismiss") { intents.dismissBanner(); true })
                }
                .padding(start = 12.dp, top = 12.dp, bottom = 12.dp, end = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            RunovaIconTile(iconOf(item.destination), BadgeTone.Primary, size = 40.dp)
            Column(Modifier.weight(1f).padding(top = 1.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    RunovaText(
                        item.title,
                        Modifier.weight(1f),
                        style = RunovaType.label.copy(fontWeight = FontWeight.SemiBold),
                        color = colors.popoverForeground,
                        maxLines = 2,
                    )
                    if (item.whenLabel.isNotEmpty()) {
                        RunovaText(
                            item.whenLabel,
                            Modifier.padding(top = 1.dp),
                            style = RunovaType.caption,
                            color = colors.mutedForeground,
                            maxLines = 1,
                        )
                    }
                }
                if (item.body.isNotEmpty()) {
                    RunovaText(item.body, style = RunovaType.small, color = colors.mutedForeground, maxLines = 2)
                }
                if (action != null) {
                    Row(
                        Modifier.padding(top = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(5.dp),
                    ) {
                        RunovaText(action, style = RunovaType.caption.copy(fontWeight = FontWeight.SemiBold), color = colors.primary, maxLines = 1)
                        RunovaIcon(RunovaIcons.Forward, size = 8.dp, color = colors.primary)
                    }
                }
            }
            Box(
                Modifier
                    .size(40.dp)
                    .clip(CircleShape)
                    .clickable(role = Role.Button, onClick = intents.dismissBanner)
                    .semantics { contentDescription = "Dismiss" },
                contentAlignment = Alignment.Center,
            ) { RunovaIcon(RunovaIcons.Close, size = 12.dp, color = colors.mutedForeground) }
        }
        // The handle that says it can be pushed back up, as the phone's own banners can.
        Box(
            Modifier
                .align(Alignment.BottomCenter)
                .padding(bottom = 5.dp)
                .size(width = 28.dp, height = 3.dp)
                .clip(CircleShape)
                .background(colors.foreground.copy(alpha = 0.16f)),
        )
    }
}
