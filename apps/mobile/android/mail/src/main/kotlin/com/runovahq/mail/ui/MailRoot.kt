package com.runovahq.mail.ui

import android.text.format.DateFormat
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.ContentTransform
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.platform.LocalAccessibilityManager
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaEmptyState
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import com.runovahq.mail.R
import kotlinx.coroutines.delay
import uniffi.runova_mail.MailCoreInterface
import uniffi.runova_mail.MailView
import uniffi.runova_mail.MailboxView
import uniffi.runova_mail.NoticeView

data class LockState(val isOn: Boolean = false, val isLocked: Boolean = false, val problem: String? = null)

/** From here the list stands beside the conversation. */
private val TWO_PANES = 600.dp

/** And from here the menu beside both. */
private val THREE_PANES = 1000.dp

@Composable
fun MailRoot(
    view: MailView?,
    lock: LockState,
    core: MailCoreInterface,
    phone: Phone,
    version: String,
    times: Times = rememberTimes(),
) {
    val overlays = remember { Overlays() }
    CompositionLocalProvider(
        LocalCore provides core,
        LocalPhone provides phone,
        LocalTimes provides times,
        LocalOverlays provides overlays,
    ) {
        Box(Modifier.fillMaxSize().background(RunovaTheme.colors.card)) {
            when {
                // Nothing behind the lock is composed, so nothing reaches a screen reader either.
                lock.isLocked -> LockScreen()
                view == null -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { MailLogo(112.dp) }
                else -> AnimatedContent(
                    view,
                    Modifier.covered(overlays.isOpen),
                    contentKey = { it.signIn != null || it.mailbox == null },
                    transitionSpec = {
                        (fadeIn(tween(220)) + scaleIn(tween(220), initialScale = 0.97f)) togetherWith fadeOut(tween(140))
                    },
                    label = "screen",
                ) { shown ->
                    val signIn = shown.signIn
                    val box = shown.mailbox
                    when {
                        signIn != null -> SignInScreen(signIn)
                        box != null -> Desk(shown, box, lock, version)
                        else -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { MailLogo(112.dp) }
                    }
                }
            }
            if (!lock.isLocked) overlays.Host()
        }
    }
}

@Composable
private fun rememberTimes(): Times {
    val context = LocalContext.current
    return remember { Times(DateFormat.is24HourFormat(context)) }
}

/** What is in front on a narrow screen. */
private enum class Front { LIST, SEARCH, READER }

private fun frontOf(view: MailView) = when {
    view.reader != null -> Front.READER
    view.search != null -> Front.SEARCH
    else -> Front.LIST
}

private fun along(isDeeper: Boolean): ContentTransform {
    val way = if (isDeeper) 1 else -1
    return (slideInHorizontally(tween(260)) { if (isDeeper) it else -it / 4 } + fadeIn(tween(180))) togetherWith
        (slideOutHorizontally(tween(260)) { if (way > 0) -it / 4 else it } + fadeOut(tween(180)))
}

@Composable
private fun Desk(view: MailView, box: MailboxView, lock: LockState, version: String) {
    val core = LocalCore.current
    var showsMenu by rememberSaveable { mutableStateOf(false) }
    var page by rememberSaveable { mutableStateOf<String?>(null) }
    // Each place is seen from its top, and each is where it was when somebody comes back from a letter.
    val lists = key(box.place, box.isUnreadOnly) { rememberLazyListState() }
    val menu = @Composable {
        Menu(view, { showsMenu = false }, { page = SETTINGS }, { page = ACCOUNTS })
    }
    val isHome = view.reader == null && view.search == null && view.composer == null && page == null
    BackHandler(isHome && box.places.any() && !box.places.first().isActive) { core.openPlace(box.places.first().id) }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val width = maxWidth
        val isCovered = page != null || showsMenu || view.composer != null
        when {
            width < TWO_PANES -> AnimatedContent(
                view to frontOf(view),
                Modifier.covered(isCovered).systemBarsPadding(),
                contentKey = { it.second },
                transitionSpec = { along(targetState.second > initialState.second) },
                label = "front",
            ) { (shown, front) ->
                val reader = shown.reader
                val search = shown.search
                when {
                    front == Front.READER && reader != null -> ReaderScreen(reader, shown.mailbox ?: box, false)
                    front == Front.SEARCH && search != null -> SearchScreen(search, null)
                    else -> MailboxScreen(shown, shown.mailbox ?: box, lists, { showsMenu = true }, { page = ACCOUNTS })
                }
            }
            else -> Row(Modifier.fillMaxSize().covered(isCovered).systemBarsPadding()) {
                val hasMenu = width >= THREE_PANES
                if (hasMenu) Box(Modifier.width(260.dp).fillMaxHeight()) { menu() }
                Box(Modifier.width(if (hasMenu) 380.dp else 320.dp).fillMaxHeight()) {
                    val search = view.search
                    if (search != null) {
                        SearchScreen(search, view.reader?.thread)
                    } else {
                        MailboxScreen(view, box, lists, { showsMenu = true }.takeIf { !hasMenu }) { page = ACCOUNTS }
                    }
                }
                Box(Modifier.weight(1f).fillMaxHeight()) {
                    val reader = view.reader
                    if (reader != null) {
                        ReaderScreen(reader, box, true)
                    } else {
                        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                            RunovaEmptyState(RunovaIcons.EnvelopeOpen, "Nothing open", "Choose a conversation to read it here.")
                        }
                    }
                }
            }
        }
        if (width < THREE_PANES) Drawer(showsMenu, { showsMenu = false }, menu)
        AnimatedContent(
            view to page,
            contentKey = { it.second },
            transitionSpec = { along(depthOf(targetState.second) >= depthOf(initialState.second)) },
            label = "page",
        ) { (shown, name) ->
            // As large as a page also when there is none, so a page that leaves is not cut.
            if (name == null) {
                Box(Modifier.fillMaxSize())
            } else {
                Box(Modifier.fillMaxSize().background(RunovaTheme.colors.card).systemBarsPadding()) {
                    SettingsPage(name, shown, lock, version) { page = it }
                }
            }
        }
        Writing(view, isWide = width >= TWO_PANES)
        // Above the buttons that answer a letter, which stay within reach.
        val hasButtons = width < TWO_PANES && view.composer == null && page == null && view.reader?.answers != null
        Notice(view.notice, Modifier.align(Alignment.BottomCenter).padding(bottom = if (hasButtons) 64.dp else 0.dp))
    }
}

/** The letter somebody writes comes up over everything else. On a wide screen it is a sheet in the middle. */
@Composable
private fun Writing(view: MailView, isWide: Boolean) {
    var last by remember { mutableStateOf(view.composer) }
    if (view.composer != null) last = view.composer
    AnimatedVisibility(view.composer != null, enter = fadeIn(tween(160)), exit = fadeOut(tween(200))) {
        val composer = last ?: return@AnimatedVisibility
        val up = slideInVertically(tween(280)) { it / 3 } + fadeIn(tween(200))
        val down = slideOutVertically(tween(220)) { it / 3 } + fadeOut(tween(160))
        Box(
            Modifier.fillMaxSize().background(if (isWide) Color.Black.copy(alpha = 0.5f) else Color.Transparent)
                .clickable(interactionSource = null, indication = null) {},
            contentAlignment = Alignment.Center,
        ) {
            val frame = if (isWide) {
                Modifier.systemBarsPadding().padding(24.dp).widthIn(max = 760.dp).fillMaxSize().clip(RoundedCornerShape(22.dp))
                    .background(RunovaTheme.colors.card)
            } else {
                Modifier.fillMaxSize().background(RunovaTheme.colors.card).systemBarsPadding()
            }
            // Another letter starts with fields of its own.
            Box(Modifier.animateEnterExit(up, down).then(frame)) { key(composer.account, composer.id) { ComposerScreen(composer) } }
        }
    }
}

/** What was done, for a moment, with the way to take it back. */
@Composable
private fun Notice(notice: NoticeView?, modifier: Modifier) {
    val core = LocalCore.current
    val colors = RunovaTheme.colors
    AnimatedContent(
        notice,
        modifier.imePadding().navigationBarsPadding().padding(horizontal = 14.dp, vertical = 14.dp).widthIn(max = 520.dp),
        contentKey = { it?.id },
        transitionSpec = {
            (slideInVertically(tween(240)) { it } + fadeIn(tween(160))) togetherWith
                (fadeOut(tween(140)) + scaleOut(tween(140), targetScale = 0.96f))
        },
        contentAlignment = Alignment.BottomCenter,
        label = "notice",
    ) { shown ->
        if (shown == null) return@AnimatedContent
        val left = remember { Animatable(1f) }
        val access = LocalAccessibilityManager.current
        LaunchedEffect(Unit) { left.animateTo(0f, tween(shown.seconds.toInt() * 1000, easing = LinearEasing)) }
        LaunchedEffect(Unit) {
            val time = shown.seconds.toLong() * 1000
            // Longer for somebody who asked the phone for more time to read and press.
            delay(access?.calculateRecommendedTimeoutMillis(time, containsText = true, containsControls = shown.canUndo) ?: time)
            core.dismissNotice(shown.id)
        }
        val shape = RoundedCornerShape(16.dp)
        Row(
            Modifier.fillMaxWidth().shadow(12.dp, shape).clip(shape).background(colors.foreground)
                .drawBehind {
                    if (shown.canUndo) {
                        drawRect(colors.primary, size = Size(size.width * left.value, 3.dp.toPx()))
                    }
                }
                .semantics { liveRegion = LiveRegionMode.Polite }
                .heightIn(min = 52.dp).padding(start = 16.dp, end = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (shown.isProblem) RunovaIcon(RunovaIcons.Warning, size = 14.dp, color = colors.background)
            RunovaText(shown.text, Modifier.weight(1f).padding(vertical = 10.dp), RunovaType.label, colors.background, maxLines = 3)
            if (shown.canUndo) NoticeButton("Undo", core::undo)
            NoticeButton(if (shown.canUndo) "Hide" else "Close") { core.dismissNotice(shown.id) }
        }
    }
}

@Composable
private fun NoticeButton(text: String, onClick: () -> Unit) {
    Box(
        Modifier.clip(RoundedCornerShape(12.dp)).clickable(role = Role.Button, onClick = onClick)
            .heightIn(min = 44.dp).padding(horizontal = 12.dp),
        contentAlignment = Alignment.Center,
    ) { RunovaText(text, style = RunovaType.label.copy(fontWeight = FontWeight.Bold), color = RunovaTheme.colors.background) }
}

@Composable
fun MailLogo(size: Dp, modifier: Modifier = Modifier) {
    val isDark = RunovaTheme.colors.background.luminance() < 0.5f
    Image(
        painterResource(if (isDark) R.drawable.mail_logo else R.drawable.mail_logo_light),
        contentDescription = null,
        modifier = modifier.size(size),
    )
}

@Composable
private fun LockScreen() {
    val phone = LocalPhone.current
    // The phone's own prompt opens by itself. The button is for after it was sent away.
    LaunchedEffect(Unit) { phone.unlock() }
    Column(
        Modifier.fillMaxSize().systemBarsPadding().padding(32.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        MailLogo(112.dp)
        Spacer(Modifier.height(8.dp))
        RunovaText("Runova Mail is locked", style = RunovaType.heading, align = TextAlign.Center)
        Spacer(Modifier.height(24.dp))
        RunovaButton(
            "Unlock",
            onClick = phone::unlock,
            modifier = Modifier.widthIn(max = 280.dp).fillMaxWidth(),
            icon = RunovaIcons.Fingerprint,
        )
    }
}
