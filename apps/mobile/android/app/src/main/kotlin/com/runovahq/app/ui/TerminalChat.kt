package com.runovahq.app.ui

import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.StartOffset
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.selection.DisableSelection
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.BadgeTone
import com.runovahq.app.design.ButtonKind
import com.runovahq.app.design.ChipTone
import com.runovahq.app.design.MonoFamily
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaChip
import com.runovahq.app.design.RunovaEmptyState
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIconTile
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaSkeleton
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import com.runovahq.app.ui.boards.RichText
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import uniffi.runova_ffi.AgentState
import uniffi.runova_ffi.ChatBody
import uniffi.runova_ffi.ChatDiffLine
import uniffi.runova_ffi.ChatEntryView
import uniffi.runova_ffi.ChatPhase
import uniffi.runova_ffi.ChatTone
import uniffi.runova_ffi.ChatToolKind
import uniffi.runova_ffi.ChatToolState
import uniffi.runova_ffi.ChatToolView
import uniffi.runova_ffi.ChatView
import uniffi.runova_ffi.ChatWaitingView
import uniffi.runova_ffi.TextBlock
import uniffi.runova_ffi.TextBlockKind

/** How close to the end still counts as being at the end, in pixels. */
private const val NEAR_THE_END = 48

/** From the edge of a copy button to its icon, so the icon lines up with the text it copies. */
private val COPY_INSET = 13.dp

/** The conversation, newest at the bottom. All of its text can be held to select. */
@Composable
internal fun TerminalChat(chat: ChatView) {
    val nothing = chat.entries.isEmpty() && chat.sent.isEmpty()
    when {
        nothing && chat.phase == ChatPhase.LOADING && chat.problem == null -> LoadingChat()
        nothing -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            RunovaEmptyState(
                RunovaIcons.Comment,
                "What should we build?",
                "Write your first message to ${chat.cliName} below. The conversation shows up here.",
            )
        }
        else -> Conversation(chat)
    }
}

@Composable
private fun Conversation(chat: ChatView) {
    val list = rememberLazyListState()
    val follows = followsTheEnd(list, chat)
    val scope = rememberCoroutineScope()
    val newestFirst = remember(chat.entries) { chat.entries.asReversed() }
    val sentLast = remember(chat.sent) { chat.sent.asReversed() }
    Box(Modifier.fillMaxSize()) {
        LazyColumn(
            Modifier.fillMaxSize().semantics { contentDescription = "Conversation" },
            state = list,
            reverseLayout = true,
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 16.dp),
        ) {
            items(sentLast, key = { "sent:${it.key}" }, contentType = { "sent" }) {
                OnItsWay(it, queued = chat.status == AgentState.WORKING)
            }
            items(newestFirst, key = { "said:${it.key}" }, contentType = { it.body::class }) { Entry(it, chat.cliName) }
            if (chat.earlier) {
                item("earlier") {
                    RunovaText(
                        "Earlier messages are in the CLI on your computer.",
                        Modifier.fillMaxWidth().padding(bottom = 16.dp),
                        style = RunovaType.caption,
                        color = RunovaTheme.colors.mutedForeground,
                        align = TextAlign.Center,
                    )
                }
            }
        }
        if (!follows) {
            RunovaChip(
                "Jump to latest",
                { scope.launch { list.scrollToItem(0) } },
                Modifier.align(Alignment.BottomCenter).padding(12.dp).clip(CircleShape).background(RunovaTheme.colors.popover),
                icon = RunovaIcons.Pull,
                tone = ChipTone.Primary,
            )
        }
    }
}

/** Keeps the newest in view, until someone scrolls up to read. Says whether it does. */
@Composable
private fun followsTheEnd(list: LazyListState, chat: ChatView): Boolean {
    var follows by remember { mutableStateOf(true) }
    LaunchedEffect(list) {
        snapshotFlow {
            val atEnd = list.firstVisibleItemIndex == 0 && list.firstVisibleItemScrollOffset < NEAR_THE_END
            list.isScrollInProgress to atEnd
        }.collect { (moving, atEnd) -> if (moving || atEnd) follows = atEnd }
    }
    LaunchedEffect(chat.entries, chat.sent) { if (follows) list.scrollToItem(0) }
    // What someone sends is always worth seeing.
    LaunchedEffect(chat.sent.lastOrNull()?.key) { if (chat.sent.isNotEmpty()) list.scrollToItem(0) }
    return follows
}

@Composable
private fun LoadingChat() {
    Column(
        Modifier.fillMaxSize().padding(16.dp).semantics { contentDescription = "Loading the conversation" },
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        RunovaSkeleton(Modifier.align(Alignment.End).fillMaxWidth(0.6f).heightIn(min = 40.dp))
        listOf(0.9f, 0.75f, 0.82f, 0.4f).forEach { RunovaSkeleton(Modifier.fillMaxWidth(it)) }
    }
}

// ---- What was said

@Composable
private fun Entry(entry: ChatEntryView, cliName: String) {
    Column(Modifier.fillMaxWidth().padding(bottom = 12.dp)) {
        if (entry.startsReply) CliName(cliName)
        when (val body = entry.body) {
            is ChatBody.You -> You(body, entry.copy)
            is ChatBody.Reply -> Reply(body.blocks, entry)
            is ChatBody.Thinking -> Thinking(entry.key, body.text)
            is ChatBody.Tool -> Tool(entry.key, body.tool, entry.copy)
            is ChatBody.Notice -> Notice(body)
        }
    }
}

@Composable
private fun CliName(name: String) {
    Row(
        Modifier.padding(top = 4.dp, bottom = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        RunovaIconTile(RunovaIcons.Agent, BadgeTone.Primary, size = 24.dp)
        RunovaText(name, style = RunovaType.labelStrong, maxLines = 1)
    }
}

@Composable
private fun Bubble(faded: Boolean = false, content: @Composable () -> Unit) {
    val colors = RunovaTheme.colors
    val shape = RoundedCornerShape(18.dp, 18.dp, 6.dp, 18.dp)
    Box(
        Modifier
            .padding(start = 48.dp)
            .graphicsLayer { alpha = if (faded) 0.7f else 1f }
            .clip(shape)
            .background(colors.primary.copy(alpha = 0.14f))
            .border(1.dp, colors.primary.copy(alpha = 0.18f), shape)
            .padding(horizontal = 14.dp, vertical = 10.dp),
    ) { content() }
}

@Composable
private fun Attachments(text: String) {
    val colors = RunovaTheme.colors
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        RunovaIcon(RunovaIcons.Attach, size = 11.dp, color = colors.mutedForeground)
        RunovaText(text, style = RunovaType.caption, color = colors.mutedForeground, maxLines = 1)
    }
}

private fun counted(count: UInt, one: String) = if (count == 1u) "1 $one" else "$count ${one}s"

@Composable
private fun You(body: ChatBody.You, copy: String) {
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End) {
        Bubble {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                if (body.text.isNotEmpty()) SelectionContainer { RunovaText(body.text) }
                if (body.images > 0u) Attachments(counted(body.images, "picture"))
            }
        }
        if (copy.isNotEmpty()) CopyButton("Copy your message", copy, Modifier.offset(x = COPY_INSET))
    }
}

@Composable
private fun OnItsWay(sent: ChatWaitingView, queued: Boolean) {
    val colors = RunovaTheme.colors
    Column(Modifier.fillMaxWidth().padding(bottom = 12.dp), horizontalAlignment = Alignment.End) {
        Bubble(faded = true) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                if (sent.text.isNotEmpty()) RunovaText(sent.text)
                if (sent.files > 0u) Attachments(counted(sent.files, "file"))
            }
        }
        Row(
            Modifier.padding(top = 6.dp, end = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            RunovaIcon(RunovaIcons.Clock, size = 10.dp, color = colors.mutedForeground)
            RunovaText(if (queued) "Queued" else "Sending", style = RunovaType.caption, color = colors.mutedForeground)
        }
    }
}

@Composable
private fun Reply(blocks: List<TextBlock>, entry: ChatEntryView) {
    Column(Modifier.fillMaxWidth()) {
        SelectionContainer {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                parts(blocks).forEach { part ->
                    val code = part.singleOrNull()?.takeIf { it.kind == TextBlockKind.CODE }
                    if (code != null) Code(code.spans.joinToString("") { it.text }) else RichText(part)
                }
            }
        }
        if (entry.endsReply) CopyButton("Copy reply", entry.copy, Modifier.offset(x = -COPY_INSET))
    }
}

/** Code stands alone, and what is between two pieces of it stays together. */
private fun parts(blocks: List<TextBlock>): List<List<TextBlock>> {
    val parts = mutableListOf<MutableList<TextBlock>>()
    blocks.forEach { block ->
        val joins = block.kind != TextBlockKind.CODE && parts.lastOrNull()?.last()?.let { it.kind != TextBlockKind.CODE } == true
        if (joins) parts.last() += block else parts += mutableListOf(block)
    }
    return parts
}

/** Code keeps its lines and scrolls sideways. */
@Composable
private fun Code(code: String) {
    val colors = RunovaTheme.colors
    val shape = RoundedCornerShape(12.dp)
    Row(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(colors.foreground.copy(alpha = 0.05f))
            .border(1.dp, colors.foreground.copy(alpha = 0.07f), shape),
        verticalAlignment = Alignment.Top,
    ) {
        Mono(code, Modifier.weight(1f).padding(start = 12.dp, top = 11.dp, bottom = 11.dp))
        DisableSelection { CopyButton("Copy code", code, wide = false) }
    }
}

@Composable
private fun Mono(text: String, modifier: Modifier = Modifier, color: Color = RunovaTheme.colors.foreground) {
    Box(modifier.horizontalScroll(rememberScrollState())) {
        BasicText(text, style = RunovaType.small.copy(fontFamily = MonoFamily, letterSpacing = TextUnit.Unspecified, color = color), softWrap = false)
    }
}

@Composable
private fun Thinking(key: String, text: String) {
    val colors = RunovaTheme.colors
    var open by rememberSaveable(key) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().animateContentSize()) {
        Row(
            Modifier
                .clip(CircleShape)
                .clickable(role = Role.Button) { open = !open }
                .semantics { stateDescription = if (open) "Open" else "Closed" }
                .heightIn(min = 36.dp)
                .padding(horizontal = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            RunovaIcon(RunovaIcons.Sparkles, size = 12.dp, color = colors.mutedForeground)
            RunovaText("Thinking", style = RunovaType.label, color = colors.mutedForeground)
            RunovaIcon(if (open) RunovaIcons.Up else RunovaIcons.Down, size = 9.dp, color = colors.mutedForeground)
        }
        if (open) {
            SelectionContainer(
                Modifier.padding(start = 9.dp, top = 4.dp)
                    .drawBehind { drawRect(colors.foreground.copy(alpha = 0.14f), size = size.copy(width = 2.dp.toPx())) }
                    .padding(start = 14.dp),
            ) { RunovaText(text, style = RunovaType.label.copy(fontWeight = FontWeight.Normal), color = colors.mutedForeground) }
        }
    }
}

private fun iconOf(kind: ChatToolKind) = when (kind) {
    ChatToolKind.SHELL -> RunovaIcons.Terminal
    ChatToolKind.READ -> RunovaIcons.File
    ChatToolKind.EDIT -> RunovaIcons.Edit
    ChatToolKind.SEARCH -> RunovaIcons.Search
    ChatToolKind.WEB -> RunovaIcons.Globe
    ChatToolKind.TASK -> RunovaIcons.Agent
    ChatToolKind.PLAN -> RunovaIcons.Checklist
    ChatToolKind.OTHER -> RunovaIcons.Bolt
}

/** One thing the CLI did, on a line, which opens to show the whole of it. */
@Composable
private fun Tool(key: String, tool: ChatToolView, copy: String) {
    val colors = RunovaTheme.colors
    val shape = RoundedCornerShape(12.dp)
    val opens = tool.detail != null || tool.output != null || tool.diff.isNotEmpty()
    var open by rememberSaveable(key) { mutableStateOf(false) }
    val name = "${tool.verb} ${tool.title}"
    val state = when (tool.state) {
        ChatToolState.RUNNING -> "Running"
        ChatToolState.DONE -> "Done"
        ChatToolState.FAILED -> "Failed"
    }
    Column(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(colors.foreground.copy(alpha = 0.03f))
            .border(1.dp, if (tool.state == ChatToolState.FAILED) colors.destructive.copy(alpha = 0.3f) else colors.foreground.copy(alpha = 0.07f), shape)
            .animateContentSize(),
    ) {
        Row(
            Modifier
                .fillMaxWidth()
                .clickable(enabled = opens, role = Role.Button) { open = !open }
                .clearAndSetSemantics {
                    contentDescription = name
                    stateDescription = state
                }
                .heightIn(min = 44.dp)
                .padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            RunovaIcon(iconOf(tool.kind), size = 12.dp, color = colors.mutedForeground)
            RunovaText(tool.verb, style = RunovaType.label, color = colors.mutedForeground, maxLines = 1)
            RunovaText(tool.title, Modifier.weight(1f), style = RunovaType.small.copy(fontFamily = MonoFamily), maxLines = 1)
            when (tool.state) {
                ChatToolState.RUNNING -> Dots()
                ChatToolState.DONE -> RunovaIcon(RunovaIcons.Check, size = 11.dp, color = colors.success)
                ChatToolState.FAILED -> RunovaIcon(RunovaIcons.Close, size = 12.dp, color = colors.destructive)
            }
            if (opens) RunovaIcon(if (open) RunovaIcons.Up else RunovaIcons.Down, size = 9.dp, color = colors.mutedForeground)
        }
        if (open && opens) {
            Box(Modifier.fillMaxWidth().heightIn(max = 1.dp).background(colors.foreground.copy(alpha = 0.07f)).padding(top = 1.dp))
            Column(Modifier.fillMaxWidth().padding(start = 12.dp, end = 4.dp, top = 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                SelectionContainer {
                    Column(Modifier.padding(end = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        tool.detail?.let { Mono(it) }
                        if (tool.diff.isNotEmpty()) Diff(tool.diff)
                        tool.output?.let {
                            Mono(it, color = if (tool.state == ChatToolState.FAILED) colors.destructive else colors.mutedForeground)
                        }
                    }
                }
                CopyButton(if (tool.diff.isEmpty()) "Copy output" else "Copy new text", copy, Modifier.offset(x = -COPY_INSET))
            }
        }
    }
}

@Composable
private fun Diff(lines: List<ChatDiffLine>) {
    val colors = RunovaTheme.colors
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).horizontalScroll(rememberScrollState())) {
        lines.forEach { line ->
            val ink = if (line.added) colors.success else colors.destructive
            Row(Modifier.widthIn(min = 400.dp).background(ink.copy(alpha = 0.1f)).padding(horizontal = 8.dp, vertical = 2.dp)) {
                val style = RunovaType.small.copy(fontFamily = MonoFamily)
                // The sign is not part of the text, so it is not copied with it.
                DisableSelection { BasicText(if (line.added) "+ " else "- ", style = style.copy(color = ink), softWrap = false) }
                BasicText(line.text, style = style.copy(color = colors.foreground), softWrap = false)
            }
        }
    }
}

@Composable
private fun Notice(notice: ChatBody.Notice) {
    val colors = RunovaTheme.colors
    val ink = when (notice.tone) {
        ChatTone.INFO -> colors.mutedForeground
        ChatTone.WARNING -> colors.warning
        ChatTone.ERROR -> colors.destructive
    }
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(ink.copy(alpha = 0.08f)).padding(horizontal = 12.dp, vertical = 9.dp),
        horizontalArrangement = Arrangement.spacedBy(9.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RunovaIcon(if (notice.tone == ChatTone.INFO) RunovaIcons.Info else RunovaIcons.Warning, size = 12.dp, color = ink)
        SelectionContainer(Modifier.weight(1f)) { RunovaText(notice.text, style = RunovaType.small) }
    }
}

/** Copies on a tap, and says so for a moment. */
@Composable
internal fun CopyButton(name: String, text: String, modifier: Modifier = Modifier, wide: Boolean = true) {
    val colors = RunovaTheme.colors
    val clipboard = LocalClipboardManager.current
    var copied by remember { mutableStateOf(false) }
    LaunchedEffect(copied) {
        if (copied) {
            delay(1600)
            copied = false
        }
    }
    Row(
        modifier
            .clip(CircleShape)
            .clickable(role = Role.Button) {
                clipboard.setText(AnnotatedString(text))
                copied = true
            }
            .semantics { contentDescription = name }
            .size(width = if (wide && copied) 84.dp else 40.dp, height = 40.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
    ) {
        RunovaIcon(if (copied) RunovaIcons.Check else RunovaIcons.Copy, size = 13.dp, color = if (copied) colors.primary else colors.mutedForeground)
        if (copied && wide) {
            RunovaText(
                "Copied",
                Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                style = RunovaType.caption,
                color = colors.primary,
                maxLines = 1,
            )
        }
    }
}

// ---- What is going on, over the box to write in

/** Three dots that take turns. */
@Composable
private fun Dots() {
    val colors = RunovaTheme.colors
    val turns = rememberInfiniteTransition(label = "working")
    Row(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
        repeat(3) { at ->
            val light by turns.animateFloat(
                0.3f, 1f,
                infiniteRepeatable(tween(450, easing = LinearEasing), RepeatMode.Reverse, StartOffset(at * 150)),
                label = "dot",
            )
            Box(Modifier.size(5.dp).graphicsLayer { alpha = light }.background(colors.primary, CircleShape))
        }
    }
}

@Composable
internal fun ChatStatus(chat: ChatView, intents: AppIntents) {
    val colors = RunovaTheme.colors
    val problem = chat.problem
    val line = Modifier.fillMaxWidth().padding(start = 16.dp, end = 10.dp)
    when {
        problem != null -> Row(line, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            RunovaIcon(RunovaIcons.Warning, size = 13.dp, color = colors.warning)
            RunovaText(problem, Modifier.weight(1f), style = RunovaType.small, maxLines = 3)
            RunovaChip("Show the CLI", { intents.showChat(false) }, icon = RunovaIcons.Terminal)
        }
        chat.status == AgentState.NEEDS_INPUT -> Question(chat.cliName, intents)
        chat.status == AgentState.WORKING -> Row(line, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Dots()
            RunovaText("${chat.cliName} is working", Modifier.weight(1f), style = RunovaType.small, color = colors.mutedForeground, maxLines = 1)
            RunovaChip("Stop", { intents.terminalInput("\u001b") }, icon = RunovaIcons.Stop)
        }
    }
}

/** The CLI waits for a yes or a no. What it asks is on its own screen, a tap away. */
@Composable
private fun Question(cliName: String, intents: AppIntents) {
    val colors = RunovaTheme.colors
    val shape = RoundedCornerShape(16.dp)
    Column(
        Modifier
            .padding(horizontal = 10.dp)
            .fillMaxWidth()
            .clip(shape)
            .background(colors.warning.copy(alpha = 0.08f))
            .border(1.dp, colors.warning.copy(alpha = 0.3f), shape)
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            RunovaIconTile(RunovaIcons.Shield, BadgeTone.Warning, size = 34.dp)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                RunovaText("$cliName is asking you something", style = RunovaType.labelStrong)
                RunovaText("Allow takes its first answer. You can also write one.", style = RunovaType.small, color = colors.mutedForeground)
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            RunovaButton("Allow", { intents.terminalInput("\r") }, Modifier.weight(1f), icon = RunovaIcons.Check)
            RunovaButton("Deny", { intents.terminalInput("\u001b") }, Modifier.weight(1f), kind = ButtonKind.Soft, icon = RunovaIcons.Close)
        }
        RunovaChip("See it in the CLI", { intents.showChat(false) }, icon = RunovaIcons.Terminal)
    }
}
