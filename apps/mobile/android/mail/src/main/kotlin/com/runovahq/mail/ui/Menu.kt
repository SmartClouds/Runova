package com.runovahq.mail.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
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
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.RunovaAvatar
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaSectionTitle
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import kotlin.math.roundToInt
import kotlinx.coroutines.launch
import uniffi.runova_mail.AccountView
import uniffi.runova_mail.MailView
import uniffi.runova_mail.PlaceKind
import uniffi.runova_mail.PlaceView

fun iconOf(kind: PlaceKind): String = when (kind) {
    PlaceKind.INBOXES -> RunovaIcons.Scenes
    PlaceKind.INBOX -> RunovaIcons.Inbox
    PlaceKind.STARRED -> RunovaIcons.Star
    PlaceKind.DRAFTS -> RunovaIcons.Drafts
    PlaceKind.SENT -> RunovaIcons.Send
    PlaceKind.ARCHIVE -> RunovaIcons.Archive
    PlaceKind.SPAM -> RunovaIcons.Ban
    PlaceKind.TRASH -> RunovaIcons.Trash
    PlaceKind.ALL -> RunovaIcons.Envelope
    PlaceKind.FOLDER -> RunovaIcons.Folder
    PlaceKind.LABEL -> RunovaIcons.Tag
}

private val MENU_WIDTH = 304.dp

/** The menu over a narrow screen. It follows a finger, and a tap beside it closes it. */
@Composable
fun Drawer(isOpen: Boolean, onClose: () -> Unit, content: @Composable () -> Unit) {
    val colors = RunovaTheme.colors
    val width = with(LocalDensity.current) { MENU_WIDTH.toPx() }
    val place = remember { Animatable(0f) }
    val scope = rememberCoroutineScope()
    BackHandler(isOpen, onClose)
    LaunchedEffect(isOpen) { place.animateTo(if (isOpen) 1f else 0f, tween(if (isOpen) 260 else 200)) }
    if (!isOpen && place.value == 0f) return
    val drag = Modifier.draggable(
        rememberDraggableState { by -> scope.launch { place.snapTo((place.value + by / width).coerceIn(0f, 1f)) } },
        Orientation.Horizontal,
        onDragStopped = { speed ->
            if (speed < -900f || (place.value < 0.6f && speed < 900f)) onClose() else place.animateTo(1f, tween(160))
        },
    )
    Box(Modifier.fillMaxSize().then(drag)) {
        Box(
            Modifier.fillMaxSize().graphicsLayer { alpha = place.value }.background(Color.Black.copy(alpha = 0.55f))
                .clickable(interactionSource = null, indication = null, onClick = onClose),
        )
        Box(
            Modifier
                .offset { IntOffset(((place.value - 1f) * width).roundToInt(), 0) }
                .width(MENU_WIDTH).fillMaxHeight()
                .clip(RoundedCornerShape(topEnd = 22.dp, bottomEnd = 22.dp)).background(colors.card)
                .clickable(interactionSource = null, indication = null) {}
                .semantics { paneTitle = "Menu" },
        ) { content() }
    }
}

/** Whose mail it is, the places it is in, and the way to the settings. [onGo] follows every tap. */
@Composable
fun Menu(view: MailView, onGo: () -> Unit, onSettings: () -> Unit, onAccounts: () -> Unit) {
    val core = LocalCore.current
    val box = view.mailbox ?: return
    var showsAccounts by remember { mutableStateOf(false) }
    fun go(run: () -> Unit): () -> Unit = {
        run()
        onGo()
    }
    Column(Modifier.fillMaxSize().systemBarsPadding().padding(horizontal = 10.dp)) {
        view.accounts.firstOrNull { it.isActive }?.let { active ->
            Whose(active, showsAccounts) { showsAccounts = !showsAccounts }
        }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
            AnimatedVisibility(showsAccounts, enter = expandVertically() + fadeIn(), exit = shrinkVertically() + fadeOut()) {
                Column(Modifier.padding(bottom = 10.dp)) {
                    for (account in view.accounts.filter { !it.isActive }) {
                        Other(
                            account,
                            go {
                                showsAccounts = false
                                if (account.isSignedOut) core.signInAgain(account.id) else core.switchAccount(account.id)
                            },
                        )
                    }
                    MenuRow("Add an account", RunovaIcons.Add, onClick = go { core.startSignIn() })
                    MenuRow("Manage accounts", RunovaIcons.Account, onClick = go(onAccounts))
                    Box(
                        Modifier.padding(horizontal = 12.dp, vertical = 6.dp).fillMaxWidth().height(1.dp)
                            .background(RunovaTheme.colors.border),
                    )
                }
            }
            val (own, built) = box.places.partition { it.kind == PlaceKind.FOLDER }
            for (place in built) Place(place, go { core.openPlace(place.id) })
            if (own.isNotEmpty()) {
                Title("Folders")
                for (place in own) Place(place, go { core.openPlace(place.id) })
            }
            if (box.labels.isNotEmpty()) {
                Title("Labels")
                for (label in box.labels) {
                    MenuRow(
                        label.name,
                        RunovaIcons.Tag,
                        isOn = label.isActive,
                        color = labelColor(label.color),
                        onClick = go { core.openPlace(label.place) },
                    )
                }
            }
            Spacer(Modifier.height(12.dp))
        }
        Box(Modifier.padding(vertical = 8.dp)) { MenuRow("Settings", RunovaIcons.Settings, onClick = go(onSettings)) }
    }
}

@Composable
private fun Title(text: String) = RunovaSectionTitle(text, Modifier.padding(start = 14.dp, top = 16.dp, bottom = 6.dp))

@Composable
private fun Whose(account: AccountView, isOpen: Boolean, onClick: () -> Unit) {
    val colors = RunovaTheme.colors
    val turn by animateFloatAsState(if (isOpen) 180f else 0f, label = "arrow")
    Row(
        Modifier.fillMaxWidth().padding(vertical = 8.dp).clip(RoundedCornerShape(14.dp))
            .clickable(role = Role.DropdownList, onClickLabel = "Show the other accounts", onClick = onClick)
            .padding(10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        RunovaAvatar(account.initials, account.tone.toInt(), size = 44.dp, ring = true)
        Column(Modifier.weight(1f)) {
            RunovaText(account.name, style = RunovaType.title, maxLines = 1)
            RunovaText(account.email, style = RunovaType.small, color = colors.mutedForeground, maxLines = 1)
        }
        RunovaIcon(RunovaIcons.Down, Modifier.graphicsLayer { rotationZ = turn }, size = 12.dp, color = colors.mutedForeground)
    }
}

@Composable
private fun Other(account: AccountView, onClick: () -> Unit) {
    val colors = RunovaTheme.colors
    Row(
        Modifier.fillMaxWidth().heightIn(min = 52.dp).clip(RoundedCornerShape(12.dp))
            .clickable(role = Role.Button, onClick = onClick).padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        RunovaAvatar(account.initials, account.tone.toInt(), size = 32.dp)
        Column(Modifier.weight(1f)) {
            RunovaText(account.name, style = RunovaType.labelStrong, maxLines = 1)
            RunovaText(
                if (account.isSignedOut) "Sign in again" else account.email,
                style = RunovaType.small,
                color = if (account.isSignedOut) colors.warning else colors.mutedForeground,
                maxLines = 1,
            )
        }
        if (account.unread > 0u) Count(account.unread, isOn = true)
    }
}

@Composable
private fun Place(place: PlaceView, onClick: () -> Unit) =
    MenuRow(place.title, iconOf(place.kind), place.isActive, place.count, place.depth.toInt(), onClick = onClick)

@Composable
private fun MenuRow(
    text: String,
    icon: String,
    isOn: Boolean = false,
    count: UInt = 0u,
    depth: Int = 0,
    color: Color? = null,
    onClick: () -> Unit,
) {
    val colors = RunovaTheme.colors
    val ink = if (isOn) colors.primary else colors.foreground.copy(alpha = 0.88f)
    Row(
        Modifier.fillMaxWidth().heightIn(min = 44.dp).clip(RoundedCornerShape(12.dp))
            .background(if (isOn) colors.primary.copy(alpha = 0.13f) else Color.Transparent)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { selected = isOn }
            .padding(start = 14.dp + 16.dp * depth, end = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        RunovaIcon(icon, size = 16.dp, color = color ?: ink.copy(alpha = if (isOn) 1f else 0.7f))
        RunovaText(
            text,
            Modifier.weight(1f),
            style = RunovaType.body.copy(fontWeight = if (isOn) FontWeight.SemiBold else FontWeight.Medium),
            color = ink,
            maxLines = 1,
        )
        if (count > 0u) Count(count, isOn)
    }
}

@Composable
private fun Count(count: UInt, isOn: Boolean) {
    val colors = RunovaTheme.colors
    RunovaText(
        if (count > 999u) "999+" else count.toString(),
        style = RunovaType.small.copy(fontWeight = FontWeight.SemiBold),
        color = if (isOn) colors.primary else colors.mutedForeground,
    )
}
