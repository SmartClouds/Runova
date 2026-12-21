package com.runovahq.app.design

import androidx.compose.animation.core.AnimationSpec
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import kotlin.math.abs
import kotlin.math.min
import kotlin.math.roundToInt
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * What a finger does that pulls a row to one side. With [showLabel] the words go beside the
 * icon, for a swipe whose icon alone would not say what it does.
 */
class RunovaSwipe(
    val icon: String,
    val label: String,
    val color: Color,
    val showLabel: Boolean = false,
    val run: () -> Unit,
) {
    /** The same, for a screen reader, which cannot swipe a row. */
    fun asAction() = CustomAccessibilityAction(label) {
        run()
        true
    }
}

/** A row that can be pulled aside. Far enough, or fast enough, and it is done. */
@Composable
fun RunovaSwipeRow(
    toRight: RunovaSwipe?,
    toLeft: RunovaSwipe?,
    modifier: Modifier = Modifier,
    content: @Composable BoxScope.() -> Unit,
) {
    val colors = RunovaTheme.colors
    val haptics = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()
    // Moved as the finger moves, in step with it. A swipe judged on a value still waiting to be
    // set was missed, and a late move stopped the way back and left the row stuck to one side.
    var pulled by remember { mutableFloatStateOf(0f) }
    var settling by remember { mutableStateOf<Job?>(null) }
    var width by remember { mutableIntStateOf(1) }
    var isFar by remember { mutableStateOf(false) }
    val right by rememberUpdatedState(toRight)
    val left by rememberUpdatedState(toLeft)
    val enough = width * 0.32f
    val swipe = if (pulled > 0f) toRight else toLeft
    val drag = rememberDraggableState { by ->
        val next = pulled + by
        // With nothing to do on that side it only gives a little, so the finger knows.
        val isFree = (next > 0f && right != null) || (next < 0f && left != null)
        pulled = if (isFree) next else pulled + by * 0.15f
        if (isFree && (abs(next) > enough) != isFar) {
            isFar = !isFar
            haptics.performHapticFeedback(
                if (isFar) HapticFeedbackType.GestureThresholdActivate else HapticFeedbackType.SegmentTick,
            )
        }
    }
    suspend fun slideTo(target: Float, spec: AnimationSpec<Float>) {
        animate(pulled, target, animationSpec = spec) { value, _ -> pulled = value }
    }
    // Its own job, not the finger's, so the row still comes back when what the swipe did takes
    // the swipe away, and a new touch stops it where it is.
    fun settle(speed: Float) {
        settling = scope.launch {
            val isThrown = speed * pulled > 0f && abs(speed) > 2_400f && abs(pulled) > enough / 3
            val chosen = if (pulled > 0f) right else left
            if (chosen != null && (isFar || isThrown)) {
                if (!isFar) haptics.performHapticFeedback(HapticFeedbackType.GestureThresholdActivate)
                slideTo(if (pulled > 0f) width.toFloat() else -width.toFloat(), tween(170))
                chosen.run()
                // It is still here when it was nothing that takes it away.
                delay(700)
            }
            isFar = false
            slideTo(0f, spring(dampingRatio = 0.8f, stiffness = 500f))
        }
    }
    Box(modifier.onSizeChanged { width = it.width.coerceAtLeast(1) }) {
        if (swipe != null && pulled != 0f) {
            val way = min(1f, abs(pulled) / enough)
            val grown by animateFloatAsState(
                if (isFar) 1.2f else 0.8f + way * 0.2f,
                spring(dampingRatio = 0.45f),
                label = "sign",
            )
            val ink = if (isFar) colors.background else swipe.color
            Box(
                Modifier.matchParentSize()
                    .background(swipe.color.copy(alpha = if (isFar) 0.9f else 0.14f + way * 0.2f))
                    .padding(horizontal = 26.dp),
                contentAlignment = if (pulled > 0f) Alignment.CenterStart else Alignment.CenterEnd,
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    RunovaIcon(
                        swipe.icon,
                        Modifier.graphicsLayer {
                            scaleX = grown
                            scaleY = grown
                        },
                        size = 20.dp,
                        color = ink,
                    )
                    if (swipe.showLabel) {
                        RunovaText(swipe.label, style = RunovaType.small.copy(fontWeight = FontWeight.SemiBold), color = ink, maxLines = 1)
                    }
                }
            }
        }
        Box(
            Modifier
                .offset { IntOffset(pulled.roundToInt(), 0) }
                .draggable(
                    drag,
                    Orientation.Horizontal,
                    enabled = toRight != null || toLeft != null,
                    onDragStarted = { settling?.cancel() },
                    onDragStopped = { settle(it) },
                )
                .background(colors.background),
        ) { content() }
    }
}
