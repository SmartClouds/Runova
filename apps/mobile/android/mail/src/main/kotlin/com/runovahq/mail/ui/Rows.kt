package com.runovahq.mail.ui

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.RunovaAvatar
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaSkeleton
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import kotlin.math.abs
import kotlin.math.min
import kotlin.math.roundToInt
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import uniffi.runova_mail.Action
import uniffi.runova_mail.Can
import uniffi.runova_mail.Going
import uniffi.runova_mail.RowView
import uniffi.runova_mail.ThreadRef

fun RowView.ref() = ThreadRef(account, thread)

/** What a finger does that pulls a row to one side. */
class Swipe(val icon: String, val label: String, val color: Color, val run: () -> Unit)

/** What pulling a row to each side does where it is: right first, then left. */
@Composable
fun swipesOf(can: Can, isUnread: Boolean, act: (Action) -> Unit): Pair<Swipe?, Swipe?> {
    val colors = RunovaTheme.colors
    fun swipe(icon: String, label: String, color: Color, action: Action) = Swipe(icon, label, color) { act(action) }
    val toRight = when {
        can.archive -> swipe(RunovaIcons.Archive, "Archive", colors.success, Action.ARCHIVE)
        can.notSpam -> swipe(RunovaIcons.Inbox, "Not spam", colors.success, Action.NOT_SPAM)
        can.restore -> swipe(RunovaIcons.Inbox, "Put it back", colors.success, Action.RESTORE)
        can.mark && isUnread -> swipe(RunovaIcons.EnvelopeOpen, "Mark as read", colors.severityInfo, Action.READ)
        can.mark -> swipe(RunovaIcons.Envelope, "Mark as unread", colors.severityInfo, Action.UNREAD)
        else -> null
    }
    val toLeft = when {
        can.trash -> swipe(RunovaIcons.Trash, "Move to the trash", colors.destructive, Action.TRASH)
        can.delete -> swipe(RunovaIcons.Trash, "Delete for good", colors.destructive, Action.DELETE)
        else -> null
    }
    return toRight to toLeft
}

/** A row that can be pulled aside. Far enough, or fast enough, and it is done. */
@Composable
fun SwipeRow(toRight: Swipe?, toLeft: Swipe?, modifier: Modifier = Modifier, content: @Composable BoxScope.() -> Unit) {
    val colors = RunovaTheme.colors
    val haptics = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()
    val pulled = remember { Animatable(0f) }
    var width by remember { mutableIntStateOf(1) }
    var isFar by remember { mutableStateOf(false) }
    val enough = width * 0.32f
    val swipe = if (pulled.value > 0f) toRight else toLeft
    val drag = rememberDraggableState { by ->
        val next = pulled.value + by
        // With nothing to do on that side it only gives a little, so the finger knows.
        val isFree = (next > 0f && toRight != null) || (next < 0f && toLeft != null)
        scope.launch { pulled.snapTo(if (isFree) next else pulled.value + by * 0.15f) }
        if (isFree && (abs(next) > enough) != isFar) {
            isFar = !isFar
            haptics.performHapticFeedback(
                if (isFar) HapticFeedbackType.GestureThresholdActivate else HapticFeedbackType.SegmentTick,
            )
        }
    }
    Box(modifier.onSizeChanged { width = it.width.coerceAtLeast(1) }) {
        if (swipe != null && pulled.value != 0f) {
            val way = min(1f, abs(pulled.value) / enough)
            val grown by animateFloatAsState(
                if (isFar) 1.2f else 0.8f + way * 0.2f,
                spring(dampingRatio = 0.45f),
                label = "sign",
            )
            Box(
                Modifier.matchParentSize()
                    .background(swipe.color.copy(alpha = if (isFar) 0.9f else 0.14f + way * 0.2f))
                    .padding(horizontal = 26.dp),
                contentAlignment = if (pulled.value > 0f) Alignment.CenterStart else Alignment.CenterEnd,
            ) {
                RunovaIcon(
                    swipe.icon,
                    Modifier.graphicsLayer {
                        scaleX = grown
                        scaleY = grown
                    },
                    size = 20.dp,
                    color = if (isFar) colors.background else swipe.color,
                )
            }
        }
        Box(
            Modifier
                .offset { IntOffset(pulled.value.roundToInt(), 0) }
                .draggable(
                    drag,
                    Orientation.Horizontal,
                    enabled = toRight != null || toLeft != null,
                    onDragStopped = { speed ->
                        val isThrown = speed * pulled.value > 0f && abs(speed) > 2_400f && abs(pulled.value) > enough / 3
                        val chosen = if (pulled.value > 0f) toRight else toLeft
                        if (chosen != null && (isFar || isThrown)) {
                            if (!isFar) haptics.performHapticFeedback(HapticFeedbackType.GestureThresholdActivate)
                            pulled.animateTo(if (pulled.value > 0f) width.toFloat() else -width.toFloat(), tween(170))
                            chosen.run()
                            // It is still here when it was nothing that takes it away.
                            delay(700)
                        }
                        isFar = false
                        pulled.animateTo(0f, spring(dampingRatio = 0.8f, stiffness = 500f))
                    },
                )
                .background(colors.background),
        ) { content() }
    }
}

private fun textOf(going: Going): String = when (going) {
    Going.DRAFT -> "Draft"
    Going.WAITING -> "Waits for a connection"
    Going.SCHEDULED -> "Scheduled"
    Going.SENDING -> "Sending"
    Going.FAILED -> "Not sent"
}

@Composable
fun GoingText(going: Going) {
    val colors = RunovaTheme.colors
    val ink = when (going) {
        Going.FAILED -> colors.destructive
        Going.DRAFT -> colors.warning
        else -> colors.severityInfo
    }
    RunovaText(textOf(going), style = RunovaType.label, color = ink, maxLines = 1)
}

/** One conversation. [onSelect] and [onStar] are left out where they make no sense. */
@Composable
fun MailRow(
    row: RowView,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
    isSelected: Boolean = false,
    isOpen: Boolean = false,
    toRight: Swipe? = null,
    toLeft: Swipe? = null,
    onSelect: (() -> Unit)? = null,
    onStar: (() -> Unit)? = null,
) {
    val colors = RunovaTheme.colors
    val strong = if (row.isUnread) FontWeight.SemiBold else FontWeight.Normal
    val fill = when {
        isSelected -> colors.primary.copy(alpha = 0.13f)
        isOpen -> colors.foreground.copy(alpha = 0.07f)
        else -> Color.Transparent
    }
    val others = buildList {
        for (swipe in listOfNotNull(toRight, toLeft)) add(actionOf(swipe.label, swipe.run))
        if (onSelect != null) add(actionOf(if (isSelected) "Deselect" else "Select", onSelect))
    }
    SwipeRow(toRight, toLeft, modifier) {
        Row(
            Modifier.fillMaxWidth().background(fill)
                .combinedClickable(
                    role = Role.Button,
                    onLongClickLabel = if (onSelect != null) "Select" else null,
                    onLongClick = onSelect,
                    onClick = onOpen,
                )
                .semantics {
                    selected = isSelected
                    if (row.isUnread) stateDescription = "Unread"
                    customActions = others
                }
                .padding(start = 4.dp, end = 6.dp, top = 10.dp, bottom = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(Modifier.padding(top = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.width(12.dp), contentAlignment = Alignment.Center) {
                    if (row.isUnread) Box(Modifier.size(7.dp).clip(CircleShape).background(colors.primary))
                }
                Face(row, isSelected, onSelect)
            }
            Row(Modifier.weight(1f), verticalAlignment = Alignment.Bottom) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Who(row, strong)
                    Row(Modifier.padding(end = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        row.going?.let { GoingText(it) }
                        RunovaText(
                            row.subject,
                            style = RunovaType.label.copy(fontWeight = strong),
                            color = colors.foreground.copy(alpha = if (row.isUnread) 1f else 0.85f),
                            maxLines = 1,
                        )
                    }
                    RunovaText(
                        row.snippet,
                        Modifier.padding(end = if (onStar != null) 36.dp else 8.dp),
                        style = RunovaType.label.copy(fontWeight = FontWeight.Normal),
                        color = colors.mutedForeground,
                        maxLines = 1,
                    )
                    if (row.labels.isNotEmpty() || row.of != null) Marks(row)
                }
            }
        }
        if (onStar != null) {
            Box(Modifier.matchParentSize(), contentAlignment = Alignment.BottomEnd) {
                Star(row.isStarred, onStar, Modifier.padding(end = 2.dp, bottom = 2.dp))
            }
        }
    }
}

private fun actionOf(label: String, run: () -> Unit) = CustomAccessibilityAction(label) {
    run()
    true
}

@Composable
private fun Who(row: RowView, weight: FontWeight) {
    val colors = RunovaTheme.colors
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(
            Modifier.weight(1f),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            RunovaText(row.who, Modifier.weight(1f, fill = false), RunovaType.body.copy(fontWeight = weight), maxLines = 1)
            if (row.count > 1u) RunovaText(row.count.toString(), style = RunovaType.small, color = colors.mutedForeground)
        }
        if (row.hasFiles) RunovaIcon(RunovaIcons.Attach, size = 12.dp, color = colors.mutedForeground, label = "Has files")
        RunovaText(
            LocalTimes.current.short(row.at),
            Modifier.padding(end = 8.dp),
            style = RunovaType.small.copy(fontWeight = weight),
            color = if (row.isUnread) colors.primary else colors.mutedForeground,
            maxLines = 1,
        )
    }
}

/** Its labels, and whose it is where several accounts are in one list. */
@Composable
private fun Marks(row: RowView) {
    Row(
        Modifier.padding(top = 4.dp, end = 36.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        row.of?.let { RunovaText(it, style = RunovaType.caption, color = RunovaTheme.colors.primary, maxLines = 1) }
        for (label in row.labels.take(3)) LabelChip(label, Modifier.weight(1f, fill = false))
        if (row.labels.size > 3) {
            RunovaText("+${row.labels.size - 3}", style = RunovaType.caption, color = RunovaTheme.colors.mutedForeground)
        }
    }
}

/** Somebody's initials, which turn into a tick when the conversation is selected. */
@Composable
private fun Face(row: RowView, isSelected: Boolean, onSelect: (() -> Unit)?) {
    val colors = RunovaTheme.colors
    val tap = if (onSelect == null) {
        Modifier
    } else {
        Modifier.clickable(role = Role.Checkbox, onClick = onSelect)
            .semantics { contentDescription = if (isSelected) "Deselect ${row.who}" else "Select ${row.who}" }
    }
    AnimatedContent(
        isSelected,
        Modifier.clip(CircleShape).then(tap),
        transitionSpec = {
            (scaleIn(tween(160), initialScale = 0.5f) + fadeIn(tween(160))) togetherWith
                (scaleOut(tween(120), targetScale = 0.5f) + fadeOut(tween(120)))
        },
        label = "face",
    ) { isOn ->
        if (isOn) {
            Box(Modifier.size(40.dp).clip(CircleShape).background(colors.primary), contentAlignment = Alignment.Center) {
                RunovaIcon(RunovaIcons.Check, size = 16.dp, color = colors.primaryForeground)
            }
        } else {
            RunovaAvatar(row.initials, row.tone.toInt())
        }
    }
}

@Composable
fun Star(isOn: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val colors = RunovaTheme.colors
    val grown by animateFloatAsState(if (isOn) 1f else 0.86f, spring(dampingRatio = 0.35f, stiffness = 600f), label = "star")
    Box(
        modifier.size(40.dp).clip(RoundedCornerShape(14.dp)).clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = if (isOn) "Remove the star" else "Star" },
        contentAlignment = Alignment.Center,
    ) {
        RunovaIcon(
            RunovaIcons.Star,
            Modifier.graphicsLayer {
                scaleX = grown
                scaleY = grown
            },
            size = 15.dp,
            color = if (isOn) colors.warning else colors.foreground.copy(alpha = 0.18f),
        )
    }
}

/** Where the rows will be. */
@Composable
fun RowSkeletons(count: Int = 9) {
    Column(Modifier.shimmer().semantics { contentDescription = "Loading" }) {
        repeat(count) { index ->
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Box(Modifier.size(40.dp).clip(CircleShape).background(RunovaTheme.colors.foreground.copy(alpha = 0.07f)))
                Column(Modifier.weight(1f).padding(top = 3.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    RunovaSkeleton(Modifier.fillMaxWidth(0.35f + (index % 3) * 0.08f))
                    RunovaSkeleton(Modifier.fillMaxWidth(0.9f - (index % 4) * 0.1f))
                    Spacer(Modifier.size(2.dp))
                }
            }
        }
    }
}
