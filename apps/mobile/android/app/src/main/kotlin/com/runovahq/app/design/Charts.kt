package com.runovahq.app.design

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** A spot along the x axis, as a share of the plot's width, and what it says there. */
data class ChartTick(val at: Float, val text: String)

/** How far a chart has grown in, from 0 to 1, starting over when [key] changes. */
@Composable
fun rememberChartGrowth(key: Any?): Float {
    val growth = remember(key) { Animatable(0f) }
    LaunchedEffect(key) { growth.animateTo(1f, tween(650, easing = FastOutSlowInEasing)) }
    return growth.value
}

/** A dashed stroke for grid lines and reference lines, in dp. */
fun DrawScope.dashes(on: Dp = 3.dp, off: Dp = 4.dp): PathEffect =
    PathEffect.dashPathEffect(floatArrayOf(on.toPx(), off.toPx()))

/**
 * The frame every chart sits in: a scale down the left whose labels sit on their own grid lines,
 * a dashed and quiet grid, a solid baseline and the ticks underneath. [yLabels] run top to bottom,
 * evenly spaced. [plot] draws inside the plot's rectangle, and [onPick] hears where a finger is as
 * a share of the plot's width.
 */
@Composable
fun RunovaChartFrame(
    yLabels: List<String>,
    ticks: List<ChartTick>,
    description: String,
    modifier: Modifier = Modifier,
    plotHeight: Dp = 168.dp,
    onPick: ((Float) -> Unit)? = null,
    plot: DrawScope.(Rect) -> Unit,
) {
    val colors = RunovaTheme.colors
    val density = LocalDensity.current
    val measurer = rememberTextMeasurer()
    val style = RunovaType.caption.copy(color = colors.mutedForeground)
    val scale = remember(yLabels, style) { yLabels.map { measurer.measure(it, style) } }
    val marks = remember(ticks, style) { ticks.map { measurer.measure(it.text, style) } }
    val gap = with(density) { 8.dp.toPx() }
    val gutter = (scale.maxOfOrNull { it.size.width } ?: 0) + gap
    val topInset = (scale.firstOrNull()?.size?.height ?: 0) / 2f
    val tickArea = (marks.maxOfOrNull { it.size.height } ?: 0) + if (marks.isEmpty()) 0f else 6 * density.density
    val total = with(density) { (topInset + tickArea).toDp() } + plotHeight
    val pick by rememberUpdatedState(onPick)
    val touch = if (onPick == null) {
        Modifier
    } else {
        fun share(x: Float, width: Int) = ((x - gutter) / (width - gutter)).coerceIn(0f, 1f)
        Modifier
            .pointerInput(gutter) { detectTapGestures { pick?.invoke(share(it.x, size.width)) } }
            .pointerInput(gutter) {
                detectDragGestures(onDragStart = { pick?.invoke(share(it.x, size.width)) }) { change, _ ->
                    pick?.invoke(share(change.position.x, size.width))
                }
            }
    }
    Canvas(
        modifier
            .fillMaxWidth()
            .height(total)
            .semantics { contentDescription = description }
            .then(touch),
    ) {
        val area = Rect(gutter, topInset, size.width, topInset + plotHeight.toPx())
        val lines = scale.size
        scale.forEachIndexed { i, text ->
            val y = if (lines <= 1) area.bottom else area.top + area.height * i / (lines - 1)
            val baseline = i == lines - 1
            drawLine(
                colors.border.copy(alpha = if (baseline) 1f else 0.7f),
                Offset(area.left, y),
                Offset(area.right, y),
                strokeWidth = 1.dp.toPx(),
                pathEffect = if (baseline) null else dashes(),
            )
            drawText(text, topLeft = Offset(gutter - gap - text.size.width, y - text.size.height / 2f))
        }
        plot(area)
        marks.forEachIndexed { i, text ->
            val x = area.left + area.width * ticks[i].at
            val left = (x - text.size.width / 2f).coerceIn(area.left, (area.right - text.size.width).coerceAtLeast(area.left))
            drawText(text, topLeft = Offset(left, area.bottom + 6.dp.toPx()))
        }
    }
}
