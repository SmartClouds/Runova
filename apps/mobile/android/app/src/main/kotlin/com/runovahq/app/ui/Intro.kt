package com.runovahq.app.ui

import androidx.activity.compose.BackHandler
import android.app.Activity
import android.content.ContextWrapper
import android.provider.Settings
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.LinearOutSlowInEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.core.view.WindowCompat
import com.runovahq.app.R
import com.runovahq.app.design.BadgeTone
import com.runovahq.app.design.RunovaBadge
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaChip
import com.runovahq.app.design.RunovaHeroIcon
import com.runovahq.app.design.RunovaIconTile
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaPalette
import com.runovahq.app.design.RunovaProgress
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaTokens
import com.runovahq.app.design.RunovaType
import com.runovahq.app.design.runovaGlass
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Set by tests, so a screenshot is always the finished picture. */
val LocalMotion = compositionLocalOf<Boolean?> { null }

/** Whether to animate, which the phone's own setting can turn off. */
@Composable
fun motionOn(): Boolean {
    val forced = LocalMotion.current
    val context = LocalContext.current
    val setting = remember(context) {
        Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) > 0f
    }
    return forced ?: setting
}

/** The app's mark, in the version drawn for this theme. */
@Composable
fun RunovaLogo(size: Dp, modifier: Modifier = Modifier) {
    val dark = RunovaTheme.colors.background.luminance() < 0.5f
    Image(
        painterResource(if (dark) R.drawable.runova_logo else R.drawable.runova_logo_light),
        "Runova",
        modifier.size(size),
    )
}

@Composable
private fun swing(motion: Boolean, from: Float, to: Float, millis: Int): Float {
    if (!motion) return to
    val transition = rememberInfiniteTransition(label = "swing")
    val value by transition.animateFloat(
        from,
        to,
        infiniteRepeatable(tween(millis, easing = FastOutSlowInEasing), RepeatMode.Reverse),
        label = "swing value",
    )
    return value
}

/** A clock from 0 to 1 that starts over every [millis]. Still, it rests at 0.3. */
@Composable
private fun flow(motion: Boolean, millis: Int): Float {
    if (!motion) return 0.3f
    val transition = rememberInfiniteTransition(label = "flow")
    val value by transition.animateFloat(
        0f,
        1f,
        infiniteRepeatable(tween(millis, easing = LinearEasing)),
        label = "flow value",
    )
    return value
}

/** Lifts a piece of a page into place each time the page comes round. */
@Composable
private fun rise(active: Boolean, motion: Boolean, delayMillis: Int): Modifier {
    var started by remember { mutableStateOf(false) }
    LaunchedEffect(active) { started = active }
    val progress by animateFloatAsState(
        if (!motion || started) 1f else 0f,
        tween(520, delayMillis, FastOutSlowInEasing),
        label = "rise",
    )
    return Modifier.graphicsLayer {
        alpha = progress
        translationY = (1f - progress) * 16.dp.toPx()
    }
}

/** Slides a piece in from one side, with a little bounce, each time the page comes round. */
@Composable
private fun slideIn(active: Boolean, motion: Boolean, delayMillis: Long, fromLeft: Boolean): Modifier {
    var started by remember { mutableStateOf(false) }
    LaunchedEffect(active) {
        if (active) delay(delayMillis)
        started = active
    }
    val progress by animateFloatAsState(
        if (!motion || started) 1f else 0f,
        spring(dampingRatio = 0.62f, stiffness = Spring.StiffnessLow),
        label = "slide",
    )
    return Modifier.graphicsLayer {
        alpha = progress.coerceIn(0f, 1f)
        translationX = (1f - progress) * (if (fromLeft) -56 else 56).dp.toPx()
    }
}

/** The same number on both apps for the same [index] and [salt], from 0 to 1. */
private fun noise(index: Int, salt: Int): Float {
    val value = sin(index * 12.9898 + salt * 78.233) * 43758.5453
    return (value - floor(value)).toFloat()
}

private class Mote(index: Int) {
    val x = noise(index, 1)
    val y = noise(index, 2)
    val radius = 0.7f + noise(index, 3) * 1.5f
    val speed = 1 + (noise(index, 4) * 2).toInt()
    val twinkle = 6 + (noise(index, 5) * 10).toInt()
    val phase = noise(index, 6)
    val strength = 0.2f + noise(index, 7) * 0.45f
}

private val Motes = List(44) { Mote(it) }

/** Specks of light drifting up the page, twinkling as they go. */
@Composable
private fun Particles(motion: Boolean, tint: () -> Color) {
    val time = flow(motion, 90_000)
    Canvas(Modifier.fillMaxSize()) {
        val color = tint()
        for (mote in Motes) {
            val y = ((mote.y - time * mote.speed) % 1f + 1f) % 1f
            val shine = 0.5f + 0.5f * sin((time * mote.twinkle + mote.phase) * 2f * PI.toFloat())
            drawCircle(
                color.copy(alpha = mote.strength * (0.3f + 0.7f * shine)),
                mote.radius.dp.toPx(),
                Offset(mote.x * size.width, y * size.height),
            )
        }
    }
}

/** A soft light behind the page, in the page's own colour. */
@Composable
private fun Aurora(motion: Boolean, tint: () -> Color) {
    val drift = swing(motion, 0f, 1f, 7000)
    Canvas(Modifier.fillMaxSize()) {
        val color = tint()
        val width = size.width
        val height = size.height
        drawRect(
            Brush.radialGradient(
                listOf(color.copy(alpha = 0.26f), Color.Transparent),
                Offset(width * (0.22f + 0.5f * drift), height * 0.2f),
                width * 0.95f,
            ),
        )
        drawRect(
            Brush.radialGradient(
                listOf(color.copy(alpha = 0.1f), Color.Transparent),
                Offset(width * (0.9f - 0.5f * drift), height * 0.56f),
                width * 0.8f,
            ),
        )
    }
}

/** The mark, with a slanted band of light crossing it, painted only where the mark is. */
@Composable
private fun SweptLogo(size: Dp, progress: () -> Float?, modifier: Modifier = Modifier) {
    Box(
        modifier
            .size(size)
            .graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
            .drawWithContent {
                drawContent()
                val across = progress()
                if (across != null && across in 0f..1f) {
                    val band = this.size.width * 0.3f
                    val middle = Offset(-band + across * (this.size.width + band * 2), this.size.height / 2)
                    val slant = Offset(1f, 0.55f) * band
                    drawRect(
                        Brush.linearGradient(
                            listOf(Color.Transparent, Color.White.copy(alpha = 0.75f), Color.Transparent),
                            middle - slant,
                            middle + slant,
                        ),
                        blendMode = BlendMode.SrcAtop,
                    )
                }
            },
    ) { RunovaLogo(size) }
}

/** A bright arc round the middle that fades in towards its glowing head, turned [degrees]. */
private fun DrawScope.orbitArc(color: Color, radius: Float, degrees: Float, width: Float) {
    rotate(degrees) {
        drawCircle(
            Brush.sweepGradient(listOf(Color.Transparent, color.copy(alpha = 0.9f)), center),
            radius,
            style = Stroke(width, cap = StrokeCap.Round),
        )
        val head = center + Offset(radius, 0f)
        drawCircle(Brush.radialGradient(listOf(color, Color.Transparent), head, 7.dp.toPx()), 7.dp.toPx(), head)
        drawCircle(Color.White, 1.8.dp.toPx(), head)
    }
}

/**
 * What fills the screen while the app gets going: the mark arrives with a bounce, a light passes
 * over it, and an arc runs round it for as long as the wait lasts.
 */
@Composable
fun RunovaSplash() {
    val colors = RunovaTheme.colors
    val motion = motionOn()
    val primary = colors.primary
    var entered by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { entered = true }
    val enter by animateFloatAsState(
        if (!motion || entered) 1f else 0f,
        spring(dampingRatio = 0.55f, stiffness = 140f),
        label = "splash",
    )
    val halo = swing(motion, 0.65f, 1f, 1400)
    val spin = flow(motion, 1300)
    val drift = flow(motion, 30_000)
    val sweep = flow(motion, 2600)
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Aurora(motion) { primary }
        Particles(motion) { primary }
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Box(
                Modifier.size(240.dp).graphicsLayer {
                    alpha = enter.coerceIn(0f, 1f)
                    val scale = 0.7f + 0.3f * enter
                    scaleX = scale
                    scaleY = scale
                },
                contentAlignment = Alignment.Center,
            ) {
                Canvas(Modifier.fillMaxSize()) {
                    drawCircle(
                        Brush.radialGradient(
                            listOf(primary.copy(alpha = 0.32f * halo), Color.Transparent),
                            center,
                            size.minDimension * (0.3f + 0.06f * halo),
                        ),
                        size.minDimension / 2,
                    )
                    rotate(drift * 360f) {
                        drawCircle(
                            colors.foreground.copy(alpha = 0.14f),
                            96.dp.toPx(),
                            style = Stroke(
                                1.dp.toPx(),
                                cap = StrokeCap.Round,
                                pathEffect = PathEffect.dashPathEffect(floatArrayOf(2.dp.toPx(), 8.dp.toPx())),
                            ),
                        )
                    }
                    drawCircle(primary.copy(alpha = 0.1f), 110.dp.toPx(), style = Stroke(2.5.dp.toPx()))
                    orbitArc(primary, 110.dp.toPx(), spin * 360f, 2.5.dp.toPx())
                }
                SweptLogo(124.dp, { if (motion) (sweep - 0.15f) / 0.4f else null })
            }
            Spacer(Modifier.height(16.dp))
            RunovaText("Runova", Modifier.then(rise(true, motion, 250)), RunovaType.heading)
            Spacer(Modifier.height(4.dp))
            RunovaText(
                "Getting things ready",
                Modifier.then(rise(true, motion, 400)),
                RunovaType.small,
                colors.mutedForeground,
            )
        }
    }
}

private data class IntroPage(val title: String, val detail: String, val tint: (RunovaPalette) -> Color)

private val IntroPages = listOf(
    IntroPage(
        "Welcome to Runova",
        "Your computers, your agents and every deploy, together in one place that fits in your pocket.",
    ) { it.primary },
    IntroPage(
        "Every computer, in your pocket",
        "See which of your machines are online and step into any of them, from anywhere.",
    ) { it.primary },
    IntroPage(
        "Your agents, one tap away",
        "Follow Claude Code, Codex and your shells as they run, and answer the moment one needs you.",
    ) { RunovaTokens.Terminal.brightCyan },
    IntroPage(
        "Ship from wherever you are",
        "Review a diff, commit, restart a container or rerun a pipeline. When something breaks, your phone hears first.",
    ) { it.warning },
    IntroPage(
        "Private by design",
        "Your phone connects straight to your computer whenever it can, and anything relayed stays end-to-end encrypted.",
    ) { it.success },
)

/** The welcome a new install opens on. Always dark, because the art is lit from behind. */
@Composable
fun IntroScreen(onDone: () -> Unit, startPage: Int = 0) {
    RunovaTheme(dark = true) {
        val colors = RunovaTheme.colors
        val motion = motionOn()
        val pager = rememberPagerState(startPage) { IntroPages.size }
        val scope = rememberCoroutineScope()
        val last = pager.currentPage == IntroPages.lastIndex
        // The key turns back a page, and only leaves from the first.
        BackHandler(enabled = pager.currentPage > 0) {
            scope.launch { pager.animateScrollToPage(pager.currentPage - 1) }
        }
        val tints = IntroPages.map { it.tint(colors) }
        // Where the pager is, between pages while a finger drags it.
        val position = {
            (pager.currentPage + pager.currentPageOffsetFraction).coerceIn(0f, IntroPages.lastIndex.toFloat())
        }
        val tint = {
            val at = position()
            val from = at.toInt().coerceAtMost(IntroPages.lastIndex - 1)
            lerp(tints[from], tints[from + 1], at - from)
        }
        LightBarIcons()
        Box(Modifier.fillMaxSize().background(colors.background)) {
            Aurora(motion, tint)
            Particles(motion, tint)
            Column(Modifier.fillMaxSize().systemBarsPadding()) {
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 60.dp).padding(horizontal = 16.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    // The welcome page has the big mark, so the small one waits for the next page.
                    Row(
                        Modifier
                            .weight(1f)
                            .graphicsLayer { alpha = position().coerceIn(0f, 1f) }
                            .then(if (pager.currentPage == 0) Modifier.clearAndSetSemantics {} else Modifier),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        RunovaLogo(30.dp)
                        Spacer(Modifier.width(6.dp))
                        RunovaText("Runova", style = RunovaType.labelStrong)
                    }
                    if (!last) RunovaChip("Skip", onClick = onDone)
                }
                HorizontalPager(pager, Modifier.weight(1f).fillMaxWidth()) { page ->
                    val active = page == pager.currentPage
                    val offset = { (pager.currentPage - page) + pager.currentPageOffsetFraction }
                    Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
                        Box(
                            Modifier
                                .weight(1f)
                                .fillMaxWidth()
                                .graphicsLayer {
                                    val away = offset()
                                    val far = abs(away).coerceAtMost(1f)
                                    translationX = away * size.width * 0.35f
                                    alpha = 1f - far * 0.6f
                                    scaleX = 1f - far * 0.08f
                                    scaleY = 1f - far * 0.08f
                                }
                                .padding(horizontal = 28.dp)
                                .clearAndSetSemantics {},
                            contentAlignment = Alignment.Center,
                        ) {
                            when (page) {
                                0 -> WelcomeArt(active, motion)
                                1 -> DevicesArt(active, motion)
                                2 -> TerminalArt(active, motion)
                                3 -> ShipArt(active, motion)
                                else -> PrivateArt(active, motion)
                            }
                        }
                        Column(
                            Modifier.graphicsLayer { translationX = offset() * size.width * 0.15f },
                            horizontalAlignment = Alignment.CenterHorizontally,
                        ) {
                            RunovaText(
                                IntroPages[page].title,
                                Modifier.padding(horizontal = 28.dp).then(rise(active, motion, 80)),
                                RunovaType.heading,
                                align = TextAlign.Center,
                            )
                            Spacer(Modifier.height(10.dp))
                            RunovaText(
                                IntroPages[page].detail,
                                Modifier.padding(horizontal = 32.dp).heightIn(min = 72.dp).then(rise(active, motion, 160)),
                                color = colors.mutedForeground,
                                align = TextAlign.Center,
                            )
                        }
                    }
                }
                PageDots(position, IntroPages.size)
                Box(Modifier.fillMaxWidth().padding(start = 24.dp, end = 24.dp, bottom = 24.dp)) {
                    Crossfade(last, animationSpec = tween(if (motion) 280 else 0), label = "finish") { finish ->
                        RunovaButton(
                            if (finish) "Get started" else "Next",
                            onClick = {
                                if (finish) onDone() else scope.launch { pager.animateScrollToPage(pager.currentPage + 1) }
                            },
                            Modifier.fillMaxWidth(),
                            icon = RunovaIcons.Forward,
                        )
                    }
                    if (last && motion) Shine(Modifier.matchParentSize())
                }
            }
        }
    }
}

/** Light status and navigation bar icons while on screen, as the intro is always dark. */
@Composable
private fun LightBarIcons() {
    val view = LocalView.current
    DisposableEffect(view) {
        var context = view.context
        while (context !is Activity && context is ContextWrapper) context = context.baseContext
        val window = (context as? Activity)?.window ?: return@DisposableEffect onDispose {}
        val bars = WindowCompat.getInsetsController(window, view)
        val status = bars.isAppearanceLightStatusBars
        val navigation = bars.isAppearanceLightNavigationBars
        bars.isAppearanceLightStatusBars = false
        bars.isAppearanceLightNavigationBars = false
        onDispose {
            bars.isAppearanceLightStatusBars = status
            bars.isAppearanceLightNavigationBars = navigation
        }
    }
}

/** A band of light that crosses the button now and then. */
@Composable
private fun Shine(modifier: Modifier) {
    val sweep = flow(true, 3800)
    Box(
        modifier.clip(CircleShape).drawBehind {
            val progress = sweep / 0.4f
            if (progress < 1f) {
                val band = size.height * 1.6f
                val x = -band + progress * (size.width + band * 2)
                drawRect(
                    Brush.linearGradient(
                        listOf(Color.Transparent, Color.White.copy(alpha = 0.34f), Color.Transparent),
                        Offset(x - band / 2, 0f),
                        Offset(x + band / 2, size.height),
                    ),
                )
            }
        },
    )
}

@Composable
private fun PageDots(position: () -> Float, count: Int) {
    val colors = RunovaTheme.colors
    val at = position()
    Row(
        Modifier.fillMaxWidth().padding(vertical = 18.dp).clearAndSetSemantics {},
        horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
    ) {
        repeat(count) { index ->
            val near = (1f - abs(at - index)).coerceIn(0f, 1f)
            Box(
                Modifier
                    .height(6.dp)
                    .width(6.dp + 18.dp * near)
                    .drawBehind {
                        if (near > 0f) {
                            val grow = 3.dp.toPx()
                            drawRoundRect(
                                colors.primary.copy(alpha = 0.14f * near),
                                Offset(-grow, -grow),
                                size.copy(size.width + grow * 2, size.height + grow * 2),
                                androidx.compose.ui.geometry.CornerRadius(size.height / 2 + grow),
                            )
                        }
                    }
                    .clip(CircleShape)
                    .background(lerp(colors.foreground.copy(alpha = 0.2f), colors.primary, near)),
            )
        }
    }
}

@Composable
private fun badgeInk(tone: BadgeTone): Color {
    val colors = RunovaTheme.colors
    return when (tone) {
        BadgeTone.Neutral -> colors.mutedForeground
        BadgeTone.Primary -> colors.primary
        BadgeTone.Success -> colors.success
        BadgeTone.Warning -> colors.warning
        BadgeTone.Danger -> colors.destructive
    }
}

@Composable
private fun ArtRow(
    icon: String,
    tone: BadgeTone,
    title: String,
    detail: String,
    badge: String,
    badgeTone: BadgeTone,
    modifier: Modifier = Modifier,
    pulse: Float? = null,
) {
    val ink = badgeInk(badgeTone)
    Row(
        modifier.fillMaxWidth().runovaGlass().padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        RunovaIconTile(icon, tone, size = 36.dp)
        Column(Modifier.weight(1f)) {
            RunovaText(title, style = RunovaType.labelStrong, maxLines = 1)
            RunovaText(detail, style = RunovaType.small, color = RunovaTheme.colors.mutedForeground, maxLines = 1)
        }
        RunovaBadge(
            badge,
            badgeTone,
            // A ring that grows out of the badge's dot, like a heartbeat.
            Modifier.drawWithContent {
                drawContent()
                if (pulse != null) {
                    drawCircle(
                        ink.copy(alpha = 0.7f * (1f - pulse)),
                        (3.dp + 7.dp * pulse).toPx(),
                        Offset(12.dp.toPx(), size.height / 2),
                        style = Stroke(1.2.dp.toPx()),
                    )
                }
            },
            dot = true,
        )
    }
}

/** A tile on a solid backing, so the rings behind it stop at its edge. */
@Composable
private fun SolidTile(icon: String, tone: BadgeTone, size: Dp, modifier: Modifier = Modifier) {
    RunovaIconTile(
        icon,
        tone,
        modifier.clip(RoundedCornerShape(12.dp)).background(RunovaTheme.colors.background),
        size = size,
    )
}

private data class Orbiter(val icon: String, val tone: BadgeTone, val outer: Boolean, val angle: Float)

// Angles are where each tile rests in the still picture, in degrees clockwise from three o'clock.
private val Orbiters = listOf(
    Orbiter(RunovaIcons.Systems, BadgeTone.Primary, false, 205f),
    Orbiter(RunovaIcons.Agent, BadgeTone.Warning, true, 330f),
    Orbiter(RunovaIcons.Shield, BadgeTone.Success, true, 115f),
)

/** The mark arrives with a bounce, a light passes over it, and what is ahead circles round it. */
@Composable
private fun WelcomeArt(active: Boolean, motion: Boolean) {
    val colors = RunovaTheme.colors
    var entered by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { entered = true }
    val enter by animateFloatAsState(
        if (!motion || entered) 1f else 0f,
        spring(dampingRatio = 0.55f, stiffness = 120f),
        label = "enter",
    )
    val moving = motion && active
    val halo = swing(moving, 0.7f, 1f, 2600)
    // Still, `flow` rests at 0.3, so turning back by that much puts each tile at its angle.
    val turn = flow(moving, 48_000) - 0.3f
    val sweep = flow(moving, 4800)
    BoxWithConstraints(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        val side = minOf(maxWidth, maxHeight, 340.dp)
        val inner = side * 0.33f
        val outer = side * 0.47f
        val mark = side * 0.44f
        Box(
            Modifier.size(side).graphicsLayer { alpha = enter.coerceIn(0f, 1f) },
            contentAlignment = Alignment.Center,
        ) {
            Canvas(Modifier.fillMaxSize()) {
                drawCircle(
                    Brush.radialGradient(
                        listOf(colors.primary.copy(alpha = 0.34f * halo), Color.Transparent),
                        center,
                        size.minDimension * (0.36f + 0.06f * halo),
                    ),
                    size.minDimension / 2,
                )
                val dash = PathEffect.dashPathEffect(floatArrayOf(2.dp.toPx(), 8.dp.toPx()))
                rotate(turn * 360f) {
                    drawCircle(
                        colors.primary.copy(alpha = 0.38f),
                        inner.toPx() * enter,
                        style = Stroke(1.2.dp.toPx(), cap = StrokeCap.Round, pathEffect = dash),
                    )
                }
                rotate(-turn * 360f) {
                    drawCircle(
                        colors.foreground.copy(alpha = 0.16f),
                        outer.toPx() * enter,
                        style = Stroke(1.dp.toPx(), cap = StrokeCap.Round, pathEffect = dash),
                    )
                }
                // Two sparks riding the rings the other way round.
                listOf(inner to 40f, outer to 250f).forEachIndexed { index, (radius, start) ->
                    val angle = (start + (if (index == 0) -1 else 1) * turn * 720f) * PI.toFloat() / 180f
                    val spot = center + Offset(cos(angle), sin(angle)) * radius.toPx()
                    drawCircle(
                        Brush.radialGradient(listOf(colors.primary, Color.Transparent), spot, 6.dp.toPx()),
                        6.dp.toPx(),
                        spot,
                    )
                    drawCircle(Color.White.copy(alpha = 0.9f), 1.5.dp.toPx(), spot)
                }
            }
            SweptLogo(
                mark,
                { if (moving) (sweep - 0.06f) / 0.3f else null },
                Modifier.graphicsLayer {
                    val scale = 0.55f + 0.45f * enter
                    scaleX = scale
                    scaleY = scale
                },
            )
            Orbiters.forEachIndexed { index, orbiter ->
                val radius = if (orbiter.outer) outer else inner
                val direction = if (orbiter.outer) -1f else 1f
                val pop by animateFloatAsState(
                    if (!motion || entered) 1f else 0f,
                    spring(dampingRatio = 0.5f, stiffness = 90f - index * 15f),
                    label = "orbiter",
                )
                SolidTile(
                    orbiter.icon,
                    orbiter.tone,
                    40.dp,
                    Modifier
                        .offset {
                            val angle = (orbiter.angle + direction * turn * 360f) * PI.toFloat() / 180f
                            val reach = radius.toPx() * enter
                            IntOffset((cos(angle) * reach).roundToInt(), (sin(angle) * reach).roundToInt())
                        }
                        .graphicsLayer {
                            scaleX = pop
                            scaleY = pop
                        },
                )
            }
        }
    }
}

/**
 * A hero tile sending out rings, like a signal. With [orbit], a bright arc also circles it, as a
 * guard would.
 */
@Composable
private fun Beacon(icon: String, active: Boolean, motion: Boolean, orbit: Boolean = false) {
    val colors = RunovaTheme.colors
    val moving = motion && active
    val wave = flow(moving, 2600)
    val turn = flow(moving, 5200)
    Box(Modifier.size(150.dp), contentAlignment = Alignment.Center) {
        Canvas(Modifier.fillMaxSize()) {
            repeat(2) { index ->
                val travel = (wave + index * 0.5f) % 1f
                drawCircle(
                    colors.primary.copy(alpha = 0.4f * (1f - travel)),
                    (38.dp + 36.dp * travel).toPx(),
                    style = Stroke(1.5.dp.toPx()),
                )
            }
            if (orbit) orbitArc(colors.primary, 50.dp.toPx(), turn * 360f, 2.dp.toPx())
        }
        RunovaHeroIcon(icon)
    }
}

@Composable
private fun DevicesArt(active: Boolean, motion: Boolean) {
    val moving = motion && active
    val pulse = if (moving) flow(true, 1800) else null
    Column(
        Modifier.fillMaxWidth(),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Beacon(RunovaIcons.Mobile, active, motion)
        ArtRow(
            RunovaIcons.Systems, BadgeTone.Primary, "Studio PC", "Windows, 3 agents running",
            "Online", BadgeTone.Success, slideIn(active, motion, 120, fromLeft = true), pulse,
        )
        ArtRow(
            RunovaIcons.Systems, BadgeTone.Primary, "MacBook Pro", "macOS",
            "Online", BadgeTone.Success, slideIn(active, motion, 240, fromLeft = false).padding(horizontal = 10.dp),
            pulse?.let { (it + 0.4f) % 1f },
        )
        ArtRow(
            RunovaIcons.Server, BadgeTone.Neutral, "Build server", "Linux",
            "Offline", BadgeTone.Neutral, slideIn(active, motion, 360, fromLeft = true).padding(horizontal = 20.dp),
        )
    }
}

private data class TerminalLine(val text: String, val strong: Boolean = false)

private val TerminalLines = listOf(
    TerminalLine("> Fix the login redirect", true),
    TerminalLine("Reading auth/session.ts"),
    TerminalLine("Edited 2 files"),
    TerminalLine("All 243 tests passed", true),
)

private val TerminalLength = TerminalLines.sumOf { it.text.length }

@Composable
private fun TerminalArt(active: Boolean, motion: Boolean) {
    val colors = RunovaTheme.colors
    val theme = RunovaTokens.Terminal
    val moving = motion && active
    var typed by remember { mutableIntStateOf(TerminalLength) }
    LaunchedEffect(moving) {
        if (!moving) {
            typed = TerminalLength
            return@LaunchedEffect
        }
        while (true) {
            typed = 0
            delay(500)
            for (line in TerminalLines) {
                repeat(line.text.length) {
                    // The prompt is typed by a person, the rest streams out of the agent.
                    delay(if (line.strong && line.text.startsWith(">")) 55 else 16)
                    typed++
                }
                delay(420)
            }
            delay(3200)
        }
    }
    val asking = typed == TerminalLength
    val blink = flow(moving, 900)
    val ask by animateFloatAsState(
        if (asking) 1f else 0f,
        if (asking) spring(dampingRatio = 0.6f, stiffness = Spring.StiffnessMediumLow) else tween(200),
        label = "asking",
    )
    val ripple = if (moving && asking) flow(true, 1400) else null
    val shape = RoundedCornerShape(18.dp)
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Column(
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(theme.background)
                .border(1.dp, colors.foreground.copy(alpha = 0.12f), shape)
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                listOf(colors.destructive, colors.warning, colors.primary).forEach {
                    Box(Modifier.size(9.dp).clip(CircleShape).background(it))
                }
                RunovaText(
                    "claude",
                    Modifier.weight(1f).padding(start = 8.dp),
                    RunovaType.small,
                    colors.mutedForeground,
                )
                RunovaBadge(
                    if (asking) "Needs input" else "Working",
                    if (asking) BadgeTone.Warning else BadgeTone.Primary,
                    dot = true,
                )
            }
            Spacer(Modifier.height(4.dp))
            var start = 0
            // The cursor sits on the first line still being typed, or after the last one.
            val cursorLine = TerminalLines.indices.firstOrNull { index ->
                typed < TerminalLines.take(index + 1).sumOf { it.text.length }
            } ?: TerminalLines.lastIndex
            TerminalLines.forEachIndexed { index, line ->
                val shown = (typed - start).coerceIn(0, line.text.length)
                start += line.text.length
                val ink = if (line.strong) theme.foreground else colors.mutedForeground
                val cursor = moving && index == cursorLine && blink < 0.55f
                val text = buildAnnotatedString {
                    withStyle(SpanStyle(color = ink)) { append(line.text.take(shown)) }
                    var rest = line.text.drop(shown)
                    if (cursor) {
                        withStyle(SpanStyle(color = theme.background, background = theme.cursor)) {
                            append(rest.firstOrNull()?.toString() ?: " ")
                        }
                        rest = rest.drop(1)
                    }
                    // Kept but unseen, so every line holds its place while it is typed.
                    withStyle(SpanStyle(color = Color.Transparent)) { append(rest) }
                }
                BasicText(text, style = RunovaType.mono, maxLines = 1, overflow = TextOverflow.Clip)
            }
        }
        ArtRow(
            RunovaIcons.Agent, BadgeTone.Warning, "Apply this change?", "Claude Code is waiting",
            "Yes", BadgeTone.Primary,
            Modifier.graphicsLayer {
                alpha = ask.coerceIn(0f, 1f)
                translationY = (1f - ask) * 28.dp.toPx()
                scaleX = 0.94f + 0.06f * ask
                scaleY = 0.94f + 0.06f * ask
            },
            ripple,
        )
    }
}

@Composable
private fun ShipArt(active: Boolean, motion: Boolean) {
    val colors = RunovaTheme.colors
    var done by remember { mutableIntStateOf(2) }
    LaunchedEffect(active, motion) {
        if (!active || !motion) {
            done = 2
            return@LaunchedEffect
        }
        while (true) {
            done = 0
            delay(1000)
            done = 1
            delay(1000)
            done = 2
            delay(1500)
            done = 3
            delay(2800)
        }
    }
    val percent by animateFloatAsState((done * 32 + 4).coerceAtMost(100).toFloat(), tween(700), label = "deploy")
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Column(
            Modifier.fillMaxWidth().runovaGlass().padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                RunovaIconTile(RunovaIcons.Git, size = 30.dp)
                RunovaText("main", Modifier.weight(1f), RunovaType.labelStrong)
                RunovaText("2 commits ahead", style = RunovaType.small, color = colors.mutedForeground)
            }
            Row(verticalAlignment = Alignment.Top) {
                PipelineStep("Build", 0, done, motion)
                PipelineLink(done > 0, motion, Modifier.weight(1f))
                PipelineStep("Test", 1, done, motion)
                PipelineLink(done > 1, motion, Modifier.weight(1f))
                PipelineStep("Deploy", 2, done, motion)
            }
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row {
                    RunovaText("Deploying to production", Modifier.weight(1f), RunovaType.small, colors.mutedForeground)
                    RunovaText("${percent.toInt()}%", style = RunovaType.small)
                }
                RunovaProgress(percent.toDouble())
            }
        }
        ArtRow(
            RunovaIcons.Deploy, BadgeTone.Success, "web-1", "Restarted just now",
            "Running", BadgeTone.Success, rise(active, motion, 200),
        )
    }
}

@Composable
private fun PipelineStep(label: String, index: Int, done: Int, motion: Boolean) {
    val colors = RunovaTheme.colors
    val finished = index < done
    val running = index == done
    val pop = remember { Animatable(1f) }
    LaunchedEffect(finished) {
        if (finished && motion) {
            pop.animateTo(1.16f, tween(140))
            pop.animateTo(1f, spring(dampingRatio = 0.35f, stiffness = Spring.StiffnessMedium))
        } else {
            pop.snapTo(1f)
        }
    }
    val breathe = if (running && motion) swing(true, 1f, 1.06f, 650) else 1f
    // The last step throws off sparks when it lands.
    val burst by animateFloatAsState(
        if (finished && index == 2 && motion) 1f else 0f,
        if (finished) tween(900, easing = LinearOutSlowInEasing) else snap(),
        label = "burst",
    )
    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        RunovaIconTile(
            when {
                finished -> RunovaIcons.Check
                running -> RunovaIcons.Bolt
                else -> RunovaIcons.Clock
            },
            when {
                finished -> BadgeTone.Success
                running -> BadgeTone.Primary
                else -> BadgeTone.Neutral
            },
            Modifier
                .drawBehind {
                    if (burst > 0f && burst < 1f) {
                        val from = (24.dp + 10.dp * burst).toPx()
                        val length = (2.dp + 8.dp * (1f - burst)).toPx()
                        repeat(8) { ray ->
                            val angle = ray * PI.toFloat() / 4f
                            val way = Offset(cos(angle), sin(angle))
                            drawLine(
                                colors.primary.copy(alpha = 1f - burst),
                                center + way * from,
                                center + way * (from + length),
                                2.dp.toPx(),
                                StrokeCap.Round,
                            )
                        }
                    }
                }
                .graphicsLayer {
                    val scale = pop.value * breathe
                    scaleX = scale
                    scaleY = scale
                },
            size = 44.dp,
        )
        RunovaText(label, style = RunovaType.caption, color = colors.mutedForeground)
    }
}

/** The line between two steps, filled as the work moves on, with a bright head while it runs. */
@Composable
private fun PipelineLink(on: Boolean, motion: Boolean, modifier: Modifier) {
    val colors = RunovaTheme.colors
    val fill by animateFloatAsState(
        if (on) 1f else 0f,
        if (motion && on) tween(700, easing = FastOutSlowInEasing) else snap(),
        label = "link",
    )
    Canvas(modifier.padding(start = 6.dp, end = 6.dp, top = 17.dp).height(10.dp)) {
        val middle = size.height / 2
        val stroke = 2.dp.toPx()
        drawLine(colors.foreground.copy(alpha = 0.12f), Offset(0f, middle), Offset(size.width, middle), stroke, StrokeCap.Round)
        if (fill > 0f) {
            val end = Offset(size.width * fill, middle)
            drawLine(colors.primary, Offset(0f, middle), end, stroke, StrokeCap.Round)
            if (fill < 1f) {
                drawCircle(Brush.radialGradient(listOf(colors.primary, Color.Transparent), end, 6.dp.toPx()), 6.dp.toPx(), end)
                drawCircle(Color.White.copy(alpha = 0.9f), 1.6.dp.toPx(), end)
            }
        }
    }
}

@Composable
private fun PrivateArt(active: Boolean, motion: Boolean) {
    val colors = RunovaTheme.colors
    val travel = flow(motion && active, 2200)
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        Beacon(RunovaIcons.Shield, active, motion, orbit = true)
        Spacer(Modifier.height(12.dp))
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            RunovaIconTile(RunovaIcons.Mobile, size = 68.dp)
            Box(Modifier.weight(1f).padding(horizontal = 10.dp), contentAlignment = Alignment.Center) {
                Canvas(Modifier.fillMaxWidth().height(24.dp)) {
                    val middle = size.height / 2
                    drawLine(
                        colors.foreground.copy(alpha = 0.22f),
                        Offset(0f, middle),
                        Offset(size.width, middle),
                        2.dp.toPx(),
                        StrokeCap.Round,
                        PathEffect.dashPathEffect(floatArrayOf(2.dp.toPx(), 7.dp.toPx())),
                    )
                    repeat(3) { index ->
                        val place = (travel + index / 3f) % 1f
                        // A short tail behind each packet.
                        listOf(0.06f to 0.18f, 0.03f to 0.4f).forEach { (back, alpha) ->
                            if (place - back > 0f) {
                                drawCircle(
                                    colors.primary.copy(alpha = alpha),
                                    (2.2.dp + 1.5.dp * alpha).toPx(),
                                    Offset(size.width * (place - back), middle),
                                )
                            }
                        }
                        drawCircle(colors.primary, 4.dp.toPx(), Offset(size.width * place, middle))
                    }
                }
                SolidTile(RunovaIcons.Lock, BadgeTone.Success, 30.dp)
            }
            RunovaIconTile(RunovaIcons.Systems, size = 68.dp)
        }
        Spacer(Modifier.height(24.dp))
        Row(rise(active, motion, 160), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            RunovaBadge("Direct", BadgeTone.Primary, dot = true)
            RunovaBadge("End-to-end encrypted", BadgeTone.Success, dot = true)
        }
    }
}
