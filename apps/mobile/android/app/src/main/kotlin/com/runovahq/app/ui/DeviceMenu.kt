package com.runovahq.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaSectionTitle
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import com.runovahq.app.design.TabItem
import kotlin.math.roundToInt
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import uniffi.runova_ffi.ConnectionView

/** A heading in the side menu and the sections under it. */
internal class MenuGroup(val title: String, val items: List<TabItem>)

/** The sections the bar at the foot has no room for. */
internal val MenuGroups = listOf(
    MenuGroup(
        "Workspace",
        listOf(
            TabItem("studio", "Studio", RunovaIcons.Studio),
            TabItem("prompts", "Prompt Builder", RunovaIcons.Sparkles),
            TabItem("teams", "Teams", RunovaIcons.Team),
            TabItem("boards", "Boards", RunovaIcons.Boards),
        ),
    ),
    MenuGroup(
        "Operations",
        listOf(
            TabItem("status", "Status", RunovaIcons.Bolt),
            TabItem("vault", "Vault", RunovaIcons.Vault),
            TabItem("deploy", "Deploy", RunovaIcons.Deploy),
            TabItem("cloudflare", "Cloudflare", RunovaIcons.Cloud),
            TabItem("monitoring", "Monitoring", RunovaIcons.Monitoring),
            TabItem("remote", "Remote", RunovaIcons.Remote),
        ),
    ),
)

internal val MenuSections = MenuGroups.flatMap { it.items }

private val MENU_WIDTH = 300.dp

/** A flick faster than this, in pixels a second, decides the menu whatever way it is pulled. */
private const val FLICK = 900f

/**
 * Where the side menu is, from 0 (away) to 1 (all the way in). It comes in from the end of the screen,
 * the side its button is on, and follows a finger both ways.
 */
@Stable
internal class SideMenu(private val scope: CoroutineScope) {
    val place = Animatable(0f)
    var isOpen by mutableStateOf(false)
        private set

    val isShown: Boolean get() = isOpen || place.value > 0f

    fun open() {
        isOpen = true
        scope.launch { place.animateTo(1f, tween(260)) }
    }

    fun close() {
        isOpen = false
        scope.launch { place.animateTo(0f, tween(200)) }
    }

    /** A finger moved [by] pixels across: towards the middle brings the menu in. */
    fun pull(by: Float, width: Float) {
        scope.launch { place.snapTo((place.value - by / width).coerceIn(0f, 1f)) }
    }

    /** The finger let go at [speed] pixels a second: the menu goes the way it was flicked, or the nearer way. */
    fun settle(speed: Float) {
        if (speed < -FLICK || (speed <= FLICK && place.value >= 0.5f)) open() else close()
    }
}

@Composable
internal fun rememberSideMenu(): SideMenu {
    val scope = rememberCoroutineScope()
    return remember { SideMenu(scope) }
}

/** A sideways swipe on what this is put on brings the menu in. Lists that move sideways keep their own swipes. */
@Composable
internal fun Modifier.swipesIn(menu: SideMenu): Modifier {
    val width = with(LocalDensity.current) { MENU_WIDTH.toPx() }
    return draggable(
        rememberDraggableState { menu.pull(it, width) },
        Orientation.Horizontal,
        onDragStopped = { menu.settle(it) },
    )
}

/** The menu over the screen, with the screen dimmed beside it. A tap beside it, back or a push away closes it. */
@Composable
internal fun BoxScope.SideMenuPanel(menu: SideMenu, content: @Composable () -> Unit) {
    val width = with(LocalDensity.current) { MENU_WIDTH.toPx() }
    BackHandler(menu.isOpen) { menu.close() }
    if (!menu.isShown) return
    Box(Modifier.matchParentSize().swipesIn(menu)) {
        Box(
            Modifier
                .fillMaxSize()
                .graphicsLayer { alpha = menu.place.value }
                .background(Color.Black.copy(alpha = 0.55f))
                .clickable(interactionSource = null, indication = null, role = Role.Button) { menu.close() }
                .semantics { contentDescription = "Close the menu" },
        )
        Box(
            Modifier
                .align(Alignment.CenterEnd)
                .offset { IntOffset(((1f - menu.place.value) * width).roundToInt(), 0) }
                .width(MENU_WIDTH)
                .fillMaxHeight()
                .clip(RoundedCornerShape(topStart = 22.dp, bottomStart = 22.dp))
                .background(RunovaTheme.colors.card)
                // A tap on the menu's own space stays on it, and does not reach the dimmed screen to close it.
                .pointerInput(Unit) { detectTapGestures {} }
                .semantics { paneTitle = "Menu" },
        ) { content() }
    }
}

/** What the side menu holds: whose computer it is, the sections the bar has no room for, and this phone. */
@Composable
internal fun DeviceMenu(
    connection: ConnectionView,
    section: String,
    onSection: (String) -> Unit,
    onForget: () -> Unit,
    onAbout: () -> Unit,
) {
    val colors = RunovaTheme.colors
    Column(Modifier.fillMaxSize().padding(horizontal = 10.dp)) {
        Row(
            Modifier.fillMaxWidth().padding(start = 8.dp, end = 8.dp, top = 18.dp, bottom = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Box(
                Modifier.size(40.dp).clip(RoundedCornerShape(12.dp)).background(colors.primary.copy(alpha = 0.13f)),
                contentAlignment = Alignment.Center,
            ) { RunovaIcon(RunovaIcons.Systems, size = 16.dp, color = colors.primary) }
            Column(Modifier.weight(1f)) {
                RunovaText(connection.systemName, style = RunovaType.title, maxLines = 1)
                RunovaText(
                    if (connection.direct == true) "Connected directly" else "Connected through the relay",
                    style = RunovaType.small,
                    color = colors.mutedForeground,
                    maxLines = 1,
                )
            }
        }
        Line()
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(bottom = 8.dp)) {
            for (group in MenuGroups) {
                RunovaSectionTitle(group.title, Modifier.padding(start = 14.dp, top = 16.dp, bottom = 6.dp))
                for (item in group.items) {
                    MenuRow(item.title, item.icon, section = item.id == section) { onSection(item.id) }
                }
            }
        }
        Line()
        Column(Modifier.padding(vertical = 8.dp)) {
            MenuRow("Forget this phone", RunovaIcons.Shield, ink = colors.destructive, onClick = onForget)
            MenuRow("About Runova", RunovaIcons.Info, onClick = onAbout)
        }
    }
}

@Composable
private fun Line() =
    Box(Modifier.padding(horizontal = 8.dp).fillMaxWidth().height(1.dp).background(RunovaTheme.colors.border))

@Composable
private fun MenuRow(text: String, icon: String, section: Boolean? = null, ink: Color? = null, onClick: () -> Unit) {
    val colors = RunovaTheme.colors
    val isOn = section == true
    val color = ink ?: if (isOn) colors.primary else colors.foreground.copy(alpha = 0.88f)
    // A section says whether it is the one open; an action such as About has nothing to say.
    val tap = if (section != null) {
        Modifier.selectable(selected = isOn, role = Role.Button, onClick = onClick)
    } else {
        Modifier.clickable(role = Role.Button, onClick = onClick)
    }
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 46.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(if (isOn) colors.primary.copy(alpha = 0.13f) else Color.Transparent)
            .then(tap)
            .padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        RunovaIcon(icon, size = 16.dp, color = if (isOn || ink != null) color else color.copy(alpha = 0.7f))
        RunovaText(
            text,
            Modifier.weight(1f),
            style = RunovaType.body.copy(fontWeight = if (isOn) FontWeight.SemiBold else FontWeight.Medium),
            color = color,
            maxLines = 1,
        )
    }
}
