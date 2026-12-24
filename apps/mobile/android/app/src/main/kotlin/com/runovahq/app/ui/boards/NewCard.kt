package com.runovahq.app.ui.boards

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.ButtonKind
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaIconButton
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaScreen
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import com.runovahq.app.ui.Attached
import com.runovahq.app.ui.GrowingField
import com.runovahq.app.ui.PickChips
import uniffi.runova_ffi.BoardIntent
import uniffi.runova_ffi.BoardListView
import uniffi.runova_ffi.BoardView

/**
 * The card being written, the same in its list and on the whole screen. A board has one, so it moves
 * along when another list is picked for it, and closing the box keeps it.
 */
@Stable
internal class CardDraft(
    list: MutableState<Long?>,
    title: MutableState<TextFieldValue>,
    about: MutableState<TextFieldValue>,
    wide: MutableState<Boolean>,
) {
    /** The list whose box is open. */
    var list by list
    var title by title
    var about by about
    var wide by wide

    val blank get() = title.text.isBlank() && about.text.isBlank()

    /** The list the full-screen editor writes for, when it is open. */
    fun wideOn(board: BoardView): BoardListView? =
        if (wide && board.canWrite) board.lists.firstOrNull { it.id == list } else null

    fun write(title: String, about: String) {
        this.title = TextFieldValue(title, TextRange(title.length))
        this.about = TextFieldValue(about, TextRange(about.length))
    }

    /** The box stays open, since cards are often written several at a time. */
    fun add(to: BoardListView, intents: BoardIntents) {
        if (blank) return
        intents.act(BoardIntent.AddCard(to.id, title.text, about.text, false))
        write("", "")
        wide = false
    }
}

/** Half a card is still there after the phone was locked. */
@Composable
internal fun rememberCardDraft(boardId: Long?): CardDraft {
    val list = rememberSaveable(boardId) { mutableStateOf<Long?>(null) }
    val title = rememberSaveable(boardId, stateSaver = TextFieldValue.Saver) { mutableStateOf(TextFieldValue()) }
    val about = rememberSaveable(boardId, stateSaver = TextFieldValue.Saver) { mutableStateOf(TextFieldValue()) }
    val wide = rememberSaveable(boardId) { mutableStateOf(false) }
    return remember(list, title, about, wide) { CardDraft(list, title, about, wide) }
}

/** Puts a card the website did not take back where it was written, once nothing else is being written. */
@Composable
internal fun BringBackCard(board: BoardView, draft: CardDraft, intents: BoardIntents) {
    val back = board.returnedCard
    val free = draft.blank && board.newCardFiles.isEmpty()
    LaunchedEffect(back, free) {
        if (back != null && free) {
            draft.list = back.listId
            draft.write(back.title, back.description)
            intents.act(BoardIntent.TakeReturnedCard)
        }
    }
}

/** Where the next card of a list is written: a line for most, and the whole screen for more. */
@Composable
internal fun AddCard(list: BoardListView, board: BoardView, draft: CardDraft, intents: BoardIntents) {
    val colors = RunovaTheme.colors
    val shape = RoundedCornerShape(16.dp)
    var attaching by remember { mutableStateOf(false) }
    val close = { draft.list = null }
    BackHandler(enabled = !draft.wide, onBack = close)
    // As a card, so that everything on it can be read over any background.
    Column(
        Modifier
            .padding(8.dp)
            .fillMaxWidth()
            .clip(shape)
            .background(colors.card)
            .border(1.dp, colors.foreground.copy(alpha = 0.08f), shape)
            .padding(vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        GrowingField(
            draft.title,
            { draft.title = it },
            { draft.wide = true },
            Modifier.padding(horizontal = 10.dp).fillMaxWidth(),
            placeholder = "What has to be done",
            label = "New card in ${list.name}",
            keyboard = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
            actions = KeyboardActions(onDone = { draft.add(list, intents) }),
        )
        if (draft.about.text.isNotBlank()) {
            RunovaText(
                draft.about.text.trim(),
                Modifier
                    .padding(horizontal = 10.dp)
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(8.dp))
                    .clickable(role = Role.Button, onClickLabel = "Edit the description") { draft.wide = true }
                    .padding(horizontal = 16.dp, vertical = 4.dp),
                RunovaType.small,
                colors.mutedForeground,
                maxLines = 2,
            )
        }
        Attached(board.newCardFiles, null, intents.newCard)
        if (attaching) PickChips(board.id.toString(), intents.newCard, Modifier.padding(horizontal = 10.dp)) { attaching = false }
        Row(Modifier.padding(start = 10.dp, end = 4.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
            RunovaButton("Add card", { draft.add(list, intents) }, enabled = !draft.blank)
            RunovaButton("Close", close, kind = ButtonKind.Soft)
            Spacer(Modifier.weight(1f))
            RunovaIconButton(
                if (attaching) RunovaIcons.Close else RunovaIcons.Attach,
                if (attaching) "Close attach" else "Attach",
                { attaching = !attaching },
                tint = if (attaching) colors.primary else colors.foreground.copy(alpha = 0.85f),
            )
        }
    }
}

/** The whole screen for a new card: its title, room for a description, and what goes with it. */
@Composable
internal fun CardEditor(list: BoardListView, board: BoardView, draft: CardDraft, error: String?, intents: BoardIntents) {
    val colors = RunovaTheme.colors
    val title = remember { FocusRequester() }
    val about = remember { FocusRequester() }
    // Whoever has a title comes here to say more.
    LaunchedEffect(Unit) { (if (draft.title.text.isBlank()) title else about).requestFocus() }
    val close = { draft.wide = false }
    Box(Modifier.fillMaxSize().background(colors.card).holdsTaps().imePadding()) {
        RunovaScreen(
            "New card",
            subtitle = "In ${list.name}",
            onBack = close,
            trailing = { RunovaIconButton(RunovaIcons.Down, "Make the editor small again", close, Modifier.padding(end = 4.dp)) },
        ) {
            EditorField(
                draft.title,
                { draft.title = it },
                "Title",
                "What has to be done",
                RunovaType.heading,
                Modifier.fillMaxWidth().heightIn(max = 130.dp).focusRequester(title),
                KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Next),
                KeyboardActions(onNext = { about.requestFocus() }),
            )
            Box(Modifier.padding(horizontal = 18.dp).fillMaxWidth().height(1.dp).background(colors.foreground.copy(alpha = 0.08f)))
            EditorField(
                draft.about,
                { draft.about = it },
                "Description",
                "Describe it. Take all the room you need.",
                RunovaType.body,
                Modifier.weight(1f).fillMaxWidth().focusRequester(about),
                KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            )
            error?.let { ProblemBar(it, Modifier.padding(12.dp)) }
            Column(
                Modifier.fillMaxWidth().background(colors.foreground.copy(alpha = 0.03f)).padding(vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Attached(board.newCardFiles, null, intents.newCard)
                Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    PickChips(board.id.toString(), intents.newCard)
                    Spacer(Modifier.weight(1f))
                    RunovaButton("Add card", { draft.add(list, intents) }, enabled = !draft.blank)
                }
            }
        }
    }
}

@Composable
private fun EditorField(
    text: TextFieldValue,
    onText: (TextFieldValue) -> Unit,
    label: String,
    hint: String,
    style: TextStyle,
    modifier: Modifier,
    keyboard: KeyboardOptions,
    actions: KeyboardActions = KeyboardActions.Default,
) {
    val colors = RunovaTheme.colors
    BasicTextField(
        text,
        onText,
        modifier.semantics { contentDescription = label },
        textStyle = style.copy(color = colors.foreground),
        cursorBrush = SolidColor(colors.primary),
        keyboardOptions = keyboard,
        keyboardActions = actions,
        decorationBox = { inner ->
            Box(Modifier.padding(horizontal = 18.dp, vertical = 14.dp)) {
                if (text.text.isEmpty()) RunovaText(hint, style = style, color = colors.mutedForeground.copy(alpha = 0.75f))
                inner()
            }
        },
    )
}
