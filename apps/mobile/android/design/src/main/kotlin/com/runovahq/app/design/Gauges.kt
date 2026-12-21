package com.runovahq.app.design

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** How full a ring reads, in the colours `RunovaProgress` turns at 75% and 90%. */
enum class RingTone {
    Calm,
    Busy,
    Hot,
    ;

    fun color(colors: RunovaPalette): Color = when (this) {
        Calm -> colors.primary
        Busy -> colors.warning
        Hot -> colors.destructive
    }
}

/** Where the arc starts and how far round it may go: three quarters, open at the foot. */
private const val START = 135f
private const val SWEEP = 270f

/**
 * A gauge as an open ring that sweeps in to [fraction], from 0 to 1, with [content] in its middle.
 * The arc glows softly over a quiet track.
 */
@Composable
fun RunovaRing(
    fraction: Float,
    tone: RingTone,
    description: String,
    modifier: Modifier = Modifier,
    size: Dp = 96.dp,
    stroke: Dp = 9.dp,
    content: @Composable BoxScope.() -> Unit,
) {
    val colors = RunovaTheme.colors
    val target = fraction.coerceIn(0f, 1f)
    val shown = remember { Animatable(0f) }
    LaunchedEffect(target) { shown.animateTo(target, tween(700, easing = FastOutSlowInEasing)) }
    val color = tone.color(colors)
    val track = colors.foreground.copy(alpha = 0.08f)
    Box(
        modifier
            .size(size)
            .semantics {
                contentDescription = description
                progressBarRangeInfo = ProgressBarRangeInfo(target, 0f..1f)
            },
        contentAlignment = Alignment.Center,
    ) {
        Canvas(Modifier.fillMaxSize()) {
            val width = stroke.toPx()
            // Room for the glow, which is wider than the arc.
            val inset = width * 0.9f
            val arc = Size(this.size.width - inset * 2, this.size.height - inset * 2)
            val topLeft = Offset(inset, inset)
            drawArc(track, START, SWEEP, false, topLeft, arc, style = Stroke(width, cap = StrokeCap.Round))
            val sweep = SWEEP * shown.value
            if (sweep > 0.5f) {
                // A soft glow under the arc, then the arc itself.
                drawArc(
                    color.copy(alpha = 0.18f),
                    START,
                    sweep,
                    false,
                    topLeft,
                    arc,
                    style = Stroke(width * 1.8f, cap = StrokeCap.Round),
                )
                drawArc(
                    color,
                    START,
                    sweep,
                    false,
                    topLeft,
                    arc,
                    style = Stroke(width, cap = StrokeCap.Round),
                )
            }
        }
        content()
    }
}

/**
 * A line of recent values, each a share from 0 to 1 of the chart's height, oldest first, with a
 * gradient under it. [second] draws a quieter line on the same scale, like the upload under the
 * download.
 */
@Composable
fun RunovaSparkline(
    points: List<Float>,
    description: String,
    modifier: Modifier = Modifier,
    color: Color = RunovaTheme.colors.primary,
    second: List<Float> = emptyList(),
    secondColor: Color = RunovaTheme.colors.foreground.copy(alpha = 0.45f),
) {
    val grid = RunovaTheme.colors.foreground.copy(alpha = 0.06f)
    Canvas(modifier.semantics { contentDescription = description }) {
        val line = 2.dp.toPx()
        // Room for the dot on the latest value.
        val edge = 6.dp.toPx()
        val wide = size.width - edge * 2
        // Quiet guides at a quarter, a half and three quarters.
        listOf(0.25f, 0.5f, 0.75f).forEach { at ->
            val y = size.height * at
            drawLine(grid, Offset(0f, y), Offset(size.width, y), 1.dp.toPx(), pathEffect = dashes())
        }
        fun pathOf(values: List<Float>): Path? {
            if (values.isEmpty()) return null
            val top = line
            val height = size.height - line * 2
            val step = if (values.size > 1) wide / (values.size - 1) else 0f
            val at = { i: Int -> Offset(edge + i * step, top + height * (1f - values[i].coerceIn(0f, 1f))) }
            return Path().apply {
                val first = at(0)
                moveTo(first.x, first.y)
                if (values.size == 1) {
                    lineTo(edge + wide, first.y)
                    return@apply
                }
                // Smooth the line through each point's middle with the one before it.
                for (i in 1 until values.size) {
                    val from = at(i - 1)
                    val to = at(i)
                    val mid = (from.x + to.x) / 2
                    cubicTo(mid, from.y, mid, to.y, to.x, to.y)
                }
            }
        }
        pathOf(second)?.let { drawPath(it, secondColor, style = Stroke(line * 0.8f, cap = StrokeCap.Round, join = StrokeJoin.Round)) }
        val main = pathOf(points) ?: return@Canvas
        val fill = Path().apply {
            addPath(main)
            lineTo(edge + wide, size.height)
            lineTo(edge, size.height)
            close()
        }
        drawPath(fill, Brush.verticalGradient(listOf(color.copy(alpha = 0.32f), color.copy(alpha = 0f))))
        drawPath(main, color, style = Stroke(line, cap = StrokeCap.Round, join = StrokeJoin.Round))
        val lastY = size.height - line - (size.height - line * 2) * points.last().coerceIn(0f, 1f)
        val last = Offset(edge + wide, lastY)
        drawCircle(color.copy(alpha = 0.25f), 6.dp.toPx(), last)
        drawCircle(color, 3.dp.toPx(), last)
    }
}
