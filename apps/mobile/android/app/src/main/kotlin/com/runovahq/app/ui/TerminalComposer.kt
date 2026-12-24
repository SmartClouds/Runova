package com.runovahq.app.ui

import android.graphics.Bitmap
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.ChipTone
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaChip
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIconButton
import com.runovahq.app.design.RunovaIconTile
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaScreen
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import uniffi.runova_ffi.MessageFileState
import uniffi.runova_ffi.MessageFileView
import uniffi.runova_ffi.TerminalView

/** What a box that takes text and files can ask for. The pickers are the activity's. */
data class ComposerIntents(
    /** Sends the message with what is attached and presses Enter. */
    val send: (String) -> Unit = {},
    /** `to` is what the files go with: the terminal, or the board of a new card. */
    val pickPhotos: (to: String) -> Unit = {},
    val pickFiles: (to: String) -> Unit = {},
    val detach: (String) -> Unit = {},
    val retry: (String) -> Unit = {},
    /** A small picture of a picked file, or null when it is not a picture. Reads storage. */
    val picture: (handle: String) -> Bitmap? = { null },
)

/** What is being written to one terminal, the same text in the small box and on the whole screen. */
class ComposerDraft(text: MutableState<TextFieldValue>, wide: MutableState<Boolean>) {
    var text by text
    var wide by wide
}

/** Half a message is still there after the phone was locked. */
@Composable
fun rememberComposerDraft(sessionId: String): ComposerDraft {
    val text = rememberSaveable(sessionId, stateSaver = TextFieldValue.Saver) { mutableStateOf(TextFieldValue()) }
    val wide = rememberSaveable(sessionId) { mutableStateOf(false) }
    return remember(text, wide) { ComposerDraft(text, wide) }
}

/** Sends what is written, unless a file still has to arrive. An empty line is Enter alone. */
private fun ComposerDraft.send(terminal: TerminalView, intents: ComposerIntents) {
    if (terminal.hold != null) return
    intents.send(text.text)
    text = TextFieldValue()
    wide = false
}

/** The box under the terminal: the keys, what is attached, and a field that grows with its text. */
@Composable
fun TerminalComposer(
    terminal: TerminalView,
    draft: ComposerDraft,
    intents: ComposerIntents,
    placeholder: String = "Type a message",
    keys: @Composable () -> Unit,
) {
    val colors = RunovaTheme.colors
    var attaching by remember { mutableStateOf(false) }
    BackHandler(enabled = attaching) { attaching = false }
    val send = { draft.send(terminal, intents) }
    Column(
        Modifier
            .fillMaxWidth()
            .background(colors.foreground.copy(alpha = 0.03f))
            .padding(top = 8.dp, bottom = 10.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (attaching) {
            PickChips(terminal.sessionId, intents, Modifier.padding(horizontal = 10.dp)) { attaching = false }
        } else {
            keys()
        }
        Attached(terminal.attachments, terminal.hold, intents)
        Row(
            Modifier.padding(horizontal = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.Bottom,
        ) {
            RunovaIconButton(
                if (attaching) RunovaIcons.Close else RunovaIcons.Attach,
                if (attaching) "Close attach" else "Attach",
                { attaching = !attaching },
                Modifier.size(44.dp).background(colors.foreground.copy(alpha = 0.05f), CircleShape),
                tint = if (attaching) colors.primary else colors.foreground.copy(alpha = 0.85f),
            )
            GrowingField(
                draft.text,
                { draft.text = it },
                { draft.wide = true },
                Modifier.weight(1f),
                placeholder = placeholder,
                label = "Command",
                keyboard = KeyboardOptions(imeAction = ImeAction.Send),
                actions = KeyboardActions(onSend = { send() }),
            )
            SendButton(terminal.hold == null, send)
        }
    }
}

/** A field that grows with its text up to six lines, with the way to the whole screen in it. */
@Composable
internal fun GrowingField(
    text: TextFieldValue,
    onText: (TextFieldValue) -> Unit,
    onWide: () -> Unit,
    modifier: Modifier,
    placeholder: String,
    label: String,
    keyboard: KeyboardOptions,
    actions: KeyboardActions,
) {
    val colors = RunovaTheme.colors
    val shape = RoundedCornerShape(22.dp)
    var focused by remember { mutableStateOf(false) }
    val edge = if (focused) colors.primary.copy(alpha = 0.5f) else colors.foreground.copy(alpha = 0.08f)
    Row(
        modifier
            .heightIn(min = 44.dp)
            .clip(shape)
            .background(colors.foreground.copy(alpha = 0.05f))
            .border(1.dp, edge, shape)
            .padding(start = 16.dp, end = 2.dp),
        verticalAlignment = Alignment.Bottom,
    ) {
        BasicTextField(
            text,
            onText,
            Modifier
                .weight(1f)
                .align(Alignment.CenterVertically)
                .padding(vertical = 11.dp)
                .onFocusChanged { focused = it.isFocused }
                .semantics { contentDescription = label },
            textStyle = RunovaType.body.copy(color = colors.foreground),
            cursorBrush = SolidColor(colors.primary),
            maxLines = 6,
            keyboardOptions = keyboard,
            keyboardActions = actions,
            decorationBox = { inner ->
                Box(contentAlignment = Alignment.CenterStart) {
                    if (text.text.isEmpty()) {
                        RunovaText(placeholder, color = colors.mutedForeground.copy(alpha = 0.75f), maxLines = 1)
                    }
                    inner()
                }
            },
        )
        ExpandButton(onWide)
    }
}

/** Two chevrons to opposite corners, the usual sign for the whole screen. */
@Composable
private fun ExpandButton(onClick: () -> Unit) {
    val tint = RunovaTheme.colors.mutedForeground
    Box(
        Modifier
            .padding(vertical = 2.dp)
            .size(40.dp)
            .clip(CircleShape)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = "Open the full-screen editor" },
        contentAlignment = Alignment.Center,
    ) {
        RunovaIcon(RunovaIcons.Up, Modifier.offset(3.5.dp, (-3.5).dp).rotate(45f), size = 12.dp, color = tint)
        RunovaIcon(RunovaIcons.Down, Modifier.offset((-3.5).dp, 3.5.dp).rotate(45f), size = 12.dp, color = tint)
    }
}

@Composable
private fun SendButton(enabled: Boolean, onClick: () -> Unit) {
    val colors = RunovaTheme.colors
    Box(
        Modifier
            .size(44.dp)
            .clip(CircleShape)
            .background(colors.primary.copy(alpha = if (enabled) 1f else 0.35f))
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = "Send" },
        contentAlignment = Alignment.Center,
    ) { RunovaIcon(RunovaIcons.Send, size = 15.dp, color = colors.primaryForeground) }
}

@Composable
internal fun PickChips(to: String, intents: ComposerIntents, modifier: Modifier = Modifier, onPicked: () -> Unit = {}) {
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        RunovaChip("Photos", { onPicked(); intents.pickPhotos(to) }, icon = RunovaIcons.Image, tone = ChipTone.Primary)
        RunovaChip("Files", { onPicked(); intents.pickFiles(to) }, icon = RunovaIcons.File, tone = ChipTone.Primary)
    }
}

/** What goes with the text, and under it why it can not go yet. */
@Composable
internal fun Attached(files: List<MessageFileView>, hold: String?, intents: ComposerIntents) {
    if (files.isEmpty()) return
    val colors = RunovaTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(
            Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            files.forEach { AttachmentCard(it, intents) }
        }
        val failure = files.firstNotNullOfOrNull { (it.state as? MessageFileState.Failed)?.message }
        (failure ?: hold)?.let {
            RunovaText(
                it,
                Modifier.padding(horizontal = 14.dp).semantics { liveRegion = LiveRegionMode.Polite },
                style = RunovaType.caption,
                color = if (failure != null) colors.destructive else colors.mutedForeground,
                maxLines = 2,
            )
        }
    }
}

@Composable
private fun AttachmentCard(file: MessageFileView, intents: ComposerIntents) {
    val colors = RunovaTheme.colors
    val shape = RoundedCornerShape(14.dp)
    val state = file.state
    val failed = state is MessageFileState.Failed
    Row(
        Modifier
            .height(56.dp)
            .clip(shape)
            .background(colors.foreground.copy(alpha = 0.05f))
            .border(1.dp, if (failed) colors.destructive.copy(alpha = 0.45f) else colors.foreground.copy(alpha = 0.08f), shape)
            .padding(start = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Thumbnail(file, intents)
        Column(Modifier.padding(start = 10.dp).widthIn(min = 64.dp, max = 132.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            RunovaText(file.name, style = RunovaType.small.copy(fontWeight = FontWeight.Medium), maxLines = 1)
            when (state) {
                is MessageFileState.Sending -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    ProgressLine(state.percent.toInt(), Modifier.weight(1f))
                    RunovaText("${state.percent}%", style = RunovaType.caption, color = colors.mutedForeground, maxLines = 1)
                }
                is MessageFileState.Failed -> RunovaText("Not sent", style = RunovaType.caption, color = colors.destructive, maxLines = 1)
                else -> RunovaText(file.sizeLabel, style = RunovaType.caption, color = colors.mutedForeground, maxLines = 1)
            }
        }
        if (failed) RunovaIconButton(RunovaIcons.Refresh, "Try ${file.name} again", { intents.retry(file.id) }, tint = colors.foreground)
        RunovaIconButton(RunovaIcons.Close, "Remove ${file.name}", { intents.detach(file.id) })
    }
}

@Composable
private fun ProgressLine(percent: Int, modifier: Modifier) {
    val colors = RunovaTheme.colors
    Box(modifier.height(4.dp).clip(CircleShape).background(colors.foreground.copy(alpha = 0.1f))) {
        Box(Modifier.fillMaxWidth(percent.coerceIn(0, 100) / 100f).height(4.dp).clip(CircleShape).background(colors.primary))
    }
}

@Composable
private fun Thumbnail(file: MessageFileView, intents: ComposerIntents) {
    val kind = kindOf(file.name)
    val picture by produceState<Bitmap?>(null, file.handle) {
        if (kind.icon == RunovaIcons.Image) value = withContext(Dispatchers.IO) { intents.picture(file.handle) }
    }
    val drawn = picture
    if (drawn == null) {
        RunovaIconTile(kind.icon, kind.tone, size = 40.dp)
    } else {
        Image(drawn.asImageBitmap(), null, Modifier.size(40.dp).clip(RoundedCornerShape(9.dp)), contentScale = ContentScale.Crop)
    }
}

/** The whole screen to write on, for more than a line. Enter starts a new line here. */
@Composable
fun TerminalEditor(terminal: TerminalView, draft: ComposerDraft, error: String?, intents: ComposerIntents, dismissError: () -> Unit) {
    val colors = RunovaTheme.colors
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    val close = { draft.wide = false }
    RunovaScreen(
        "Write a message",
        subtitle = "To ${terminal.title}",
        onBack = close,
        trailing = { RunovaIconButton(RunovaIcons.Down, "Make the editor small again", close, Modifier.padding(end = 4.dp)) },
    ) {
        BasicTextField(
            draft.text,
            { draft.text = it },
            Modifier
                .weight(1f)
                .fillMaxWidth()
                .focusRequester(focus)
                .semantics { contentDescription = "Message" },
            textStyle = RunovaType.body.copy(color = colors.foreground),
            cursorBrush = SolidColor(colors.primary),
            decorationBox = { inner ->
                Box(Modifier.fillMaxSize().padding(horizontal = 18.dp, vertical = 16.dp)) {
                    if (draft.text.text.isEmpty()) {
                        RunovaText("What should it do? Take all the room you need.", color = colors.mutedForeground.copy(alpha = 0.75f))
                    }
                    inner()
                }
            },
        )
        error?.let { ErrorLine(it, dismissError) }
        Column(
            Modifier.fillMaxWidth().background(colors.foreground.copy(alpha = 0.03f)).padding(vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Attached(terminal.attachments, terminal.hold, intents)
            Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                PickChips(terminal.sessionId, intents)
                Spacer(Modifier.weight(1f))
                val ready = terminal.hold == null && (draft.text.text.isNotBlank() || terminal.attachments.isNotEmpty())
                RunovaButton("Send", { draft.send(terminal, intents) }, icon = RunovaIcons.Send, enabled = ready)
            }
        }
    }
}
