package com.runovahq.mail.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.spring
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.runovaGlass
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Pulling the list down asks for what is new. */
@Composable
fun PullToRefresh(
    isRefreshing: Boolean,
    onRefresh: () -> Unit,
    modifier: Modifier = Modifier,
    content: @Composable BoxScope.() -> Unit,
) {
    val colors = RunovaTheme.colors
    val haptics = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()
    val enough = with(LocalDensity.current) { 68.dp.toPx() }
    val pulled = remember { Animatable(0f) }
    val refresh by rememberUpdatedState(onRefresh)
    // Between letting go and the core saying that it looks.
    var wasAsked by remember { mutableStateOf(false) }
    val isBusy = isRefreshing || wasAsked
    val isBusyNow by rememberUpdatedState(isBusy)
    LaunchedEffect(isBusy) {
        pulled.animateTo(if (isBusy) enough else 0f, spring(dampingRatio = 0.8f, stiffness = 420f))
    }
    LaunchedEffect(wasAsked, isRefreshing) {
        if (!wasAsked) return@LaunchedEffect
        // Even an answer that is there at once is seen to have been asked for.
        delay(500)
        wasAsked = false
    }
    val connection = remember {
        object : NestedScrollConnection {
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                if (isBusyNow || available.y >= 0f || pulled.value <= 0f) return Offset.Zero
                val used = max(available.y, -pulled.value)
                scope.launch { pulled.snapTo(pulled.value + used) }
                return Offset(0f, used)
            }

            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
                if (isBusyNow || available.y <= 0f || source != NestedScrollSource.UserInput) return Offset.Zero
                val before = pulled.value
                // It gets harder the further it goes.
                val next = before + available.y * 0.5f * (1f - min(0.8f, before / (enough * 2.2f)))
                if (before < enough && next >= enough) {
                    haptics.performHapticFeedback(HapticFeedbackType.GestureThresholdActivate)
                }
                scope.launch { pulled.snapTo(next) }
                return available
            }

            override suspend fun onPreFling(available: Velocity): Velocity {
                if (isBusyNow || pulled.value <= 0f) return Velocity.Zero
                if (pulled.value >= enough) {
                    wasAsked = true
                    refresh()
                } else {
                    pulled.animateTo(0f, spring(stiffness = 500f))
                }
                return available
            }
        }
    }
    Box(modifier.nestedScroll(connection)) {
        Box(Modifier.offset { IntOffset(0, (pulled.value * 0.55f).roundToInt()) }, content = content)
        if (pulled.value <= 1f) return@Box
        val way = min(1f, pulled.value / enough)
        Box(
            Modifier.align(Alignment.TopCenter)
                .offset { IntOffset(0, (pulled.value * 0.75f - 40.dp.toPx()).roundToInt()) }
                .graphicsLayer {
                    alpha = way
                    scaleX = 0.6f + way * 0.4f
                    scaleY = scaleX
                }
                .size(36.dp).clip(CircleShape).background(colors.popover).runovaGlass(CircleShape)
                .semantics { contentDescription = "Looking for new mail" },
            contentAlignment = Alignment.Center,
        ) {
            if (isBusy) {
                Spinner()
            } else {
                Canvas(Modifier.size(18.dp)) {
                    val line = 2.dp.toPx()
                    drawArc(
                        colors.primary, -90f + 180f * way, 280f * way, false, Offset(line / 2, line / 2),
                        Size(size.width - line, size.height - line), style = Stroke(line, cap = StrokeCap.Round),
                    )
                }
            }
        }
    }
}
