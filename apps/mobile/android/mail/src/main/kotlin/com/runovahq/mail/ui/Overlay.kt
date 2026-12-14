package com.runovahq.mail.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.AnimatedVisibilityScope
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.NonSkippableComposable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.ButtonKind
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaShape
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import com.runovahq.app.design.runovaGlass
import kotlin.math.roundToInt
import kotlinx.coroutines.launch

/** What lies over the whole screen, whichever pane it was opened from. */
class Overlays {
    internal class Layer(val content: @Composable () -> Unit) {
        var isOpen by mutableStateOf(false)
        var round by mutableIntStateOf(0)
    }

    internal val layers = mutableStateListOf<Layer>()

    /** Something lies over the screen, so nobody reads or taps what is under it. */
    val isOpen: Boolean get() = layers.any { it.isOpen }

    @Composable
    fun Host() {
        for (layer in layers) key(layer) { Show(layer) }
    }

    @Composable
    private fun Show(layer: Layer) = CompositionLocalProvider(LocalRound provides layer.round) { layer.content() }
}

/**
 * Draws a layer anew each time its owner was. Compose loses that when the owner is measured on its own,
 * as in a list, and then a dialog that was closed stays. A static local is what leaves nothing out.
 */
private val LocalRound = staticCompositionLocalOf { 0 }

val LocalOverlays = staticCompositionLocalOf<Overlays> { error("The overlays are given at the root.") }

@Composable
@NonSkippableComposable
private fun Over(isOpen: Boolean, content: @Composable () -> Unit) {
    val overlays = LocalOverlays.current
    val latest by rememberUpdatedState(content)
    val layer = remember { Overlays.Layer { latest() } }
    SideEffect {
        layer.isOpen = isOpen
        layer.round += 1
    }
    DisposableEffect(overlays) {
        overlays.layers += layer
        onDispose { overlays.layers -= layer }
    }
}

/** Leaves what is covered out of what a screen reader says. It is still drawn. */
fun Modifier.covered(isCovered: Boolean): Modifier = if (isCovered) clearAndSetSemantics {} else this

/** Keeps what it was about while it goes, so the words do not vanish before the rest does. */
@Composable
@NonSkippableComposable
private fun <T : Any> Lasting(about: T?, onDismiss: () -> Unit, content: @Composable AnimatedVisibilityScope.(T) -> Unit) {
    var last by remember { mutableStateOf(about) }
    if (about != null) last = about
    val shown = last ?: return
    Over(about != null) {
        val dismiss by rememberUpdatedState(onDismiss)
        BackHandler(about != null, onDismiss)
        AnimatedVisibility(about != null, enter = fadeIn(tween(160)), exit = fadeOut(tween(180))) {
            Box(
                Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.55f))
                    .pointerInput(Unit) { detectTapGestures { dismiss() } },
            )
            content(shown)
        }
    }
}

/** Keeps a tap from what is behind it. Being clickable would make it one big button to a screen reader. */
private fun Modifier.keepsTaps() = pointerInput(Unit) { detectTapGestures { } }

/** Asks before something that can not be taken back. [about] is what it is about, or null when closed. */
@Composable
@NonSkippableComposable
fun <T : Any> MailDialog(
    about: T?,
    title: (T) -> String,
    detail: (T) -> String,
    action: String,
    onDismiss: () -> Unit,
    cancel: String = "Cancel",
    kind: ButtonKind = ButtonKind.Danger,
    onCancel: () -> Unit = onDismiss,
    /** False where what is confirmed closes it by itself. */
    closesFirst: Boolean = true,
    onConfirm: (T) -> Unit,
) {
    Lasting(about, onDismiss) { shown ->
        Card(title(shown)) {
            RunovaText(detail(shown), color = RunovaTheme.colors.mutedForeground)
            Row(Modifier.padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                RunovaButton(cancel, onCancel, Modifier.weight(1f), kind = ButtonKind.Soft)
                RunovaButton(
                    action,
                    {
                        if (closesFirst) onDismiss()
                        onConfirm(shown)
                    },
                    Modifier.weight(1f),
                    kind = kind,
                )
            }
        }
    }
}

/** A dialog with something to fill in. */
@Composable
@NonSkippableComposable
fun <T : Any> MailForm(about: T?, title: (T) -> String, onDismiss: () -> Unit, content: @Composable ColumnScope.(T) -> Unit) {
    Lasting(about, onDismiss) { shown -> Card(title(shown)) { content(shown) } }
}

@Composable
private fun AnimatedVisibilityScope.Card(title: String, content: @Composable ColumnScope.() -> Unit) {
    Box(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().imePadding(), contentAlignment = Alignment.Center) {
        val shape = RoundedCornerShape(RunovaShape.lg + 8.dp)
        Column(
            Modifier
                .animateEnterExit(scaleIn(tween(200), initialScale = 0.94f), scaleOut(tween(160), targetScale = 0.97f))
                .padding(24.dp).widthIn(max = 420.dp).fillMaxWidth()
                .clip(shape).background(RunovaTheme.colors.popover).runovaGlass(shape)
                .keepsTaps()
                .semantics { paneTitle = title }
                .verticalScroll(rememberScrollState())
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            RunovaText(title, Modifier.semantics { heading() }, style = RunovaType.title)
            content()
        }
    }
}

/** Choices that come up from the bottom, and go when they are pulled down. */
@Composable
@NonSkippableComposable
fun <T : Any> MailSheet(about: T?, title: String, onDismiss: () -> Unit, content: @Composable ColumnScope.(T) -> Unit) {
    Lasting(about, onDismiss) { shown ->
        BoxWithConstraints(
            Modifier.fillMaxSize().statusBarsPadding().imePadding(),
            contentAlignment = Alignment.BottomCenter,
        ) {
            val colors = RunovaTheme.colors
            val shape = RoundedCornerShape(topStart = 22.dp, topEnd = 22.dp)
            val pulled = remember { Animatable(0f) }
            val scope = rememberCoroutineScope()
            val far = with(LocalDensity.current) { 96.dp.toPx() }
            val pull = { by: Float -> scope.launch { pulled.snapTo((pulled.value + by).coerceAtLeast(0f)) } }
            val letGo = { speed: Float ->
                if (pulled.value > far || speed > 1_800f) onDismiss() else scope.launch { pulled.animateTo(0f) }
            }
            val fromContent = remember {
                object : NestedScrollConnection {
                    override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                        if (pulled.value <= 0f || available.y >= 0f) return Offset.Zero
                        pull(available.y)
                        return available
                    }

                    override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
                        if (available.y <= 0f || source != NestedScrollSource.UserInput) return Offset.Zero
                        pull(available.y)
                        return available
                    }

                    override suspend fun onPreFling(available: Velocity): Velocity {
                        if (pulled.value <= 0f) return Velocity.Zero
                        letGo(available.y)
                        return available
                    }
                }
            }
            Column(
                Modifier
                    .animateEnterExit(slideInVertically(tween(260)) { it }, slideOutVertically(tween(200)) { it })
                    .offset { IntOffset(0, pulled.value.roundToInt()) }
                    .widthIn(max = 560.dp).fillMaxWidth().heightIn(max = maxHeight * 0.86f)
                    .clip(shape).background(colors.popover).runovaGlass(shape)
                    .keepsTaps()
                    .draggable(rememberDraggableState { pull(it) }, Orientation.Vertical, onDragStopped = { letGo(it) })
                    .semantics { paneTitle = title },
            ) {
                Box(
                    Modifier.align(Alignment.CenterHorizontally).padding(top = 10.dp).size(36.dp, 4.dp)
                        .clip(CircleShape).background(colors.foreground.copy(alpha = 0.2f)),
                )
                RunovaText(
                    title,
                    Modifier.padding(start = 20.dp, end = 20.dp, top = 12.dp, bottom = 6.dp).semantics { heading() },
                    style = RunovaType.title,
                    maxLines = 2,
                )
                Column(
                    Modifier.nestedScroll(fromContent).verticalScroll(rememberScrollState())
                        .navigationBarsPadding().padding(start = 10.dp, end = 10.dp, bottom = 12.dp),
                ) { content(shown) }
            }
        }
    }
}

/** One choice in a sheet. */
@Composable
fun SheetRow(
    text: String,
    onClick: () -> Unit,
    icon: String? = null,
    detail: String? = null,
    isOn: Boolean? = null,
    isDanger: Boolean = false,
    indent: Int = 0,
    lead: (@Composable () -> Unit)? = null,
) {
    val colors = RunovaTheme.colors
    val ink = if (isDanger) colors.destructive else colors.foreground
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(RoundedCornerShape(12.dp))
            .clickable(role = if (isOn == null) Role.Button else Role.Checkbox, onClick = onClick)
            .semantics(mergeDescendants = true) { if (isOn != null) selected = isOn }
            .padding(start = 10.dp + 18.dp * indent, end = 10.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        if (lead != null) {
            Box(Modifier.size(22.dp), contentAlignment = Alignment.Center) { lead() }
        } else if (icon != null) {
            Box(Modifier.size(22.dp), contentAlignment = Alignment.Center) {
                RunovaIcon(icon, size = 16.dp, color = if (isDanger) ink else colors.foreground.copy(alpha = 0.75f))
            }
        }
        Column(Modifier.weight(1f)) {
            RunovaText(text, style = RunovaType.body, color = ink, maxLines = 1)
            if (detail != null) RunovaText(detail, style = RunovaType.small, color = colors.mutedForeground, maxLines = 2)
        }
        if (isOn == true) {
            RunovaIcon(RunovaIcons.Check, Modifier.semantics { contentDescription = "On" }, size = 14.dp, color = colors.primary)
        }
    }
}
