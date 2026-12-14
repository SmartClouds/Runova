package com.runovahq.mail.ui

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import uniffi.runova_mail.FileKind
import uniffi.runova_mail.LabelView

/** A round button with nothing but a sign, at least as large as a finger. */
@Composable
fun RoundButton(
    icon: String,
    label: String,
    modifier: Modifier = Modifier,
    isPlain: Boolean = false,
    isOn: Boolean = false,
    isEnabled: Boolean = true,
    color: Color? = null,
    onClick: () -> Unit,
) {
    val colors = RunovaTheme.colors
    val fill = when {
        isOn -> colors.primary.copy(alpha = 0.14f)
        isPlain -> Color.Transparent
        else -> colors.foreground.copy(alpha = 0.05f)
    }
    val ink = color ?: if (isOn) colors.primary else colors.foreground.copy(alpha = 0.88f)
    Box(
        modifier.size(44.dp).clip(CircleShape).clickable(enabled = isEnabled, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label }.alpha(if (isEnabled) 1f else 0.35f),
        contentAlignment = Alignment.Center,
    ) {
        Box(Modifier.size(36.dp).clip(CircleShape).background(fill), contentAlignment = Alignment.Center) {
            RunovaIcon(icon, size = 15.dp, color = ink)
        }
    }
}

private val LABEL_COLORS = mapOf(
    "gray" to Color.hsl(220f, 0.09f, 0.55f),
    "red" to Color.hsl(0f, 0.72f, 0.55f),
    "orange" to Color.hsl(25f, 0.90f, 0.52f),
    "yellow" to Color.hsl(45f, 0.90f, 0.48f),
    "green" to Color.hsl(142f, 0.60f, 0.40f),
    "teal" to Color.hsl(175f, 0.65f, 0.38f),
    "blue" to Color.hsl(214f, 0.80f, 0.55f),
    "purple" to Color.hsl(265f, 0.65f, 0.60f),
    "pink" to Color.hsl(330f, 0.70f, 0.58f),
    "brown" to Color.hsl(25f, 0.40f, 0.42f),
)

val LABEL_COLOR_NAMES = LABEL_COLORS.keys.toList()

fun labelColor(name: String): Color = LABEL_COLORS[name] ?: LABEL_COLORS.getValue("gray")

@Composable
fun LabelDot(color: String, size: Dp = 10.dp) = Box(Modifier.size(size).clip(CircleShape).background(labelColor(color)))

@Composable
fun LabelChip(label: LabelView, modifier: Modifier = Modifier, onClick: (() -> Unit)? = null) {
    val colors = RunovaTheme.colors
    Row(
        modifier.widthIn(max = 140.dp).heightIn(min = 18.dp).clip(CircleShape)
            .background(colors.foreground.copy(alpha = 0.06f))
            .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier)
            .padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        LabelDot(label.color, 7.dp)
        RunovaText(label.name, style = RunovaType.caption, color = colors.foreground.copy(alpha = 0.8f), maxLines = 1)
    }
}

/** Something is on its way. */
@Composable
fun Spinner(modifier: Modifier = Modifier, size: Dp = 18.dp, color: Color = RunovaTheme.colors.primary) {
    val turn by rememberInfiniteTransition("spinner").animateFloat(
        0f, 360f, infiniteRepeatable(tween(850, easing = LinearEasing)), "turn",
    )
    Canvas(modifier.size(size)) {
        val line = Stroke(width = 2.dp.toPx(), cap = StrokeCap.Round)
        val inset = line.width / 2
        val area = androidx.compose.ui.geometry.Size(this.size.width - line.width, this.size.height - line.width)
        drawArc(color.copy(alpha = 0.18f), 0f, 360f, false, Offset(inset, inset), area, style = line)
        drawArc(color, turn - 90f, 90f, false, Offset(inset, inset), area, style = line)
    }
}

/** A light that passes over the places where something will be. */
@Composable
fun Modifier.shimmer(): Modifier {
    val light = RunovaTheme.colors.foreground.copy(alpha = 0.16f)
    val passed by rememberInfiniteTransition("shimmer").animateFloat(
        -1f, 2f, infiniteRepeatable(tween(1_300, easing = LinearEasing), RepeatMode.Restart), "passed",
    )
    return graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }.drawWithContent {
        drawContent()
        val start = size.width * passed
        drawRect(
            Brush.horizontalGradient(
                listOf(Color.Transparent, light, Color.Transparent), start, start + size.width * 0.6f,
            ),
            blendMode = BlendMode.SrcAtop,
        )
    }
}

fun iconOf(kind: FileKind): String = when (kind) {
    FileKind.PDF -> RunovaIcons.FilePdf
    FileKind.IMAGE -> RunovaIcons.FileImage
    FileKind.VIDEO -> RunovaIcons.FileVideo
    FileKind.AUDIO -> RunovaIcons.FileAudio
    FileKind.WORD -> RunovaIcons.FileWord
    FileKind.SHEET -> RunovaIcons.FileSheet
    FileKind.SLIDES -> RunovaIcons.FileSlides
    FileKind.ZIP -> RunovaIcons.FileZip
    FileKind.CODE -> RunovaIcons.FileCode
    FileKind.TEXT -> RunovaIcons.Logs
    FileKind.OTHER -> RunovaIcons.File
}
