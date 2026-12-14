package com.runovahq.mail.ui

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.text.format.DateFormat
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.ButtonKind
import com.runovahq.app.design.ChipTone
import com.runovahq.app.design.RunovaChip
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIconTile
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaIsland
import com.runovahq.app.design.RunovaSkeleton
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import java.time.LocalDate
import java.time.ZoneId
import uniffi.runova_mail.Below
import uniffi.runova_mail.ComposerFileView
import uniffi.runova_mail.ComposerView
import uniffi.runova_mail.Doubt
import uniffi.runova_mail.Field
import uniffi.runova_mail.MailException
import uniffi.runova_mail.SaveState

/** A letter somebody writes. Every change goes to the core, which keeps it. */
@Composable
fun ComposerScreen(view: ComposerView) {
    val core = LocalCore.current
    // Filled in again only when the core says that the fields start over.
    val people = remember(view.revision) {
        Field.entries.associateWith { field ->
            val start = when (field) {
                Field.TO -> view.to
                Field.CC -> view.cc
                Field.BCC -> view.bcc
            }
            PeopleState(start) { core.setPeople(field, it) }
        }
    }
    val handle = remember { EditorHandle() }
    var sheet by remember { mutableStateOf<ComposerSheet?>(null) }
    val keyboard = LocalFocusManager.current
    val close = {
        people.values.forEach(PeopleState::commit)
        core.closeComposer()
    }
    val send = { at: Long? ->
        people.values.forEach(PeopleState::commit)
        keyboard.clearFocus()
        core.send(at)
    }
    BackHandler(onBack = close)
    Column(Modifier.fillMaxSize().imePadding()) {
        Bar(view, close, { sheet = ComposerSheet.ATTACH }, { sheet = ComposerSheet.MORE }) { send(null) }
        RunovaIsland(Modifier.weight(1f).padding(bottom = 6.dp)) {
            if (view.isLoading) {
                Column(Modifier.shimmer().padding(18.dp).weight(1f), verticalArrangement = Arrangement.spacedBy(18.dp)) {
                    for (width in listOf(0.5f, 0.4f, 0.7f, 0.95f, 0.85f)) RunovaSkeleton(Modifier.fillMaxWidth(width))
                }
            } else {
                Letter(view, people, handle, { sheet = ComposerSheet.FROM })
                EditorBar(
                    handle,
                    Modifier.background(RunovaTheme.colors.card.copy(alpha = 0.6f)).padding(vertical = 2.dp),
                )
            }
        }
    }
    ComposerSheets(sheet, view, { sheet = it }, send)
    Doubts(view.doubt)
}

@Composable
private fun Bar(view: ComposerView, onClose: () -> Unit, onAttach: () -> Unit, onMore: () -> Unit, onSend: () -> Unit) {
    val colors = RunovaTheme.colors
    Row(
        Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(start = 6.dp, end = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RoundButton(RunovaIcons.Close, "Close and keep as a draft", onClick = onClose)
        AnimatedContent(
            savedText(view.state),
            Modifier.weight(1f).padding(horizontal = 8.dp).semantics { liveRegion = LiveRegionMode.Polite },
            transitionSpec = { fadeIn(tween(200)) togetherWith fadeOut(tween(120)) },
            label = "saved",
        ) { RunovaText(it, style = RunovaType.small, color = colors.mutedForeground, maxLines = 1) }
        RoundButton(RunovaIcons.Attach, "Attach", isPlain = true, isEnabled = !view.isLoading, onClick = onAttach)
        RoundButton(RunovaIcons.More, "More", isPlain = true, isEnabled = !view.isLoading, onClick = onMore)
        Row(
            Modifier.padding(start = 4.dp).clip(CircleShape)
                .background(if (view.isLoading) colors.primary.copy(alpha = 0.4f) else colors.primary)
                .clickable(enabled = !view.isLoading, role = Role.Button, onClick = onSend)
                .height(40.dp).padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            RunovaIcon(RunovaIcons.Send, size = 13.dp, color = colors.primaryForeground)
            RunovaText("Send", style = RunovaType.label.copy(fontWeight = FontWeight.SemiBold), color = colors.primaryForeground)
        }
    }
}

private fun savedText(state: SaveState): String = when (state) {
    SaveState.NEW -> "New message"
    SaveState.WAITING, SaveState.SAVING -> "Saving…"
    SaveState.SAVED -> "Saved as a draft"
    SaveState.ON_PHONE -> "Saved on this phone"
    SaveState.CONFLICT, SaveState.GONE -> "Not saved"
}

@Composable
private fun ColumnScope.Letter(
    view: ComposerView,
    people: Map<Field, PeopleState>,
    handle: EditorHandle,
    onFrom: () -> Unit,
) {
    val core = LocalCore.current
    val to = people.getValue(Field.TO)
    val (cc, bcc) = people.getValue(Field.CC) to people.getValue(Field.BCC)
    var showsAll by remember(view.revision) { mutableStateOf(cc.people.isNotEmpty() || bcc.people.isNotEmpty()) }
    val focuses = remember { List(4) { FocusRequester() } }
    LaunchedEffect(view.revision) {
        // An answer knows who it is for, so the cursor goes where the words go.
        if (to.people.isEmpty()) focuses[0].requestFocus() else handle.focus()
    }
    Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
        Troubles(view)
        if (view.identities.size > 1) From(view, onFrom)
        PeopleField("To", to, focus = focuses[0], onNext = { focuses[if (showsAll) 1 else 3].requestFocus() }) {
            if (!showsAll) RoundButton(RunovaIcons.Down, "Show Cc and Bcc", isPlain = true) { showsAll = true }
        }
        Hairline()
        AnimatedVisibility(showsAll, enter = expandVertically() + fadeIn(), exit = shrinkVertically() + fadeOut()) {
            Column {
                PeopleField("Cc", cc, focus = focuses[1], onNext = { focuses[2].requestFocus() })
                Hairline()
                PeopleField("Bcc", bcc, focus = focuses[2], onNext = { focuses[3].requestFocus() })
                Hairline()
            }
        }
        Subject(view, focuses[3]) { handle.focus() }
        Hairline()
        RichEditor(
            view.text,
            view.revision,
            handle,
            "Write something…",
            Modifier.padding(horizontal = 16.dp, vertical = 14.dp),
        ) { core.setText(it) }
        Files(view)
        BelowText(view)
        // Pressing the empty rest of the page is pressing the text.
        Box(
            Modifier.fillMaxWidth().height(160.dp).clickable(interactionSource = null, indication = null) { handle.focus() },
        )
    }
}

@Composable
private fun Hairline() = Box(
    Modifier.padding(horizontal = 16.dp).fillMaxWidth().height(1.dp).background(RunovaTheme.colors.border.copy(alpha = 0.7f)),
)

@Composable
private fun From(view: ComposerView, onClick: () -> Unit) {
    val colors = RunovaTheme.colors
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(role = Role.DropdownList, onClick = onClick)
            .padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RunovaText("From", Modifier.width(44.dp), color = colors.mutedForeground, maxLines = 1)
        RunovaText(view.from.orEmpty(), Modifier.weight(1f), maxLines = 1)
        RunovaIcon(RunovaIcons.Down, size = 11.dp, color = colors.mutedForeground)
    }
    Hairline()
}

@Composable
private fun Subject(view: ComposerView, focus: FocusRequester, onNext: () -> Unit) {
    val core = LocalCore.current
    val colors = RunovaTheme.colors
    var subject by remember(view.revision) { mutableStateOf(view.subject) }
    BasicTextField(
        subject,
        {
            subject = it
            core.setSubject(it)
        },
        Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = 16.dp, vertical = 13.dp).focusRequester(focus)
            .semantics { contentDescription = "Subject" },
        singleLine = true,
        textStyle = RunovaType.title.copy(color = colors.foreground),
        cursorBrush = SolidColor(colors.primary),
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Next),
        keyboardActions = KeyboardActions(onNext = { onNext() }),
        decorationBox = { inner ->
            Box(contentAlignment = Alignment.CenterStart) {
                if (subject.isEmpty()) RunovaText("Subject", style = RunovaType.title, color = colors.mutedForeground)
                inner()
            }
        },
    )
}

/** What stands in the way, with what there is to do about it. */
@Composable
private fun Troubles(view: ComposerView) {
    val core = LocalCore.current
    val colors = RunovaTheme.colors
    when (view.state) {
        SaveState.CONFLICT -> Trouble("This draft was changed on another device too.", colors.warning) {
            RunovaChip("Keep this one", core::keepMine, tone = ChipTone.Primary)
            RunovaChip("Take the other", core::takeTheirs)
        }
        SaveState.GONE -> Trouble("This draft was sent or thrown away on another device.", colors.warning) {
            RunovaChip("Go on as a new one", core::startAnew, tone = ChipTone.Primary)
        }
        else -> Unit
    }
    AnimatedVisibility(view.problem != null, enter = expandVertically() + fadeIn(), exit = shrinkVertically() + fadeOut()) {
        var said by remember { mutableStateOf("") }
        view.problem?.let { said = it }
        Trouble(said, colors.destructive)
    }
}

@Composable
private fun Trouble(text: String, color: Color, actions: (@Composable () -> Unit)? = null) {
    Column(
        Modifier.fillMaxWidth().background(color.copy(alpha = 0.12f)).padding(horizontal = 16.dp, vertical = 11.dp)
            .semantics { liveRegion = LiveRegionMode.Polite },
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            RunovaIcon(RunovaIcons.Warning, Modifier.padding(top = 2.dp), size = 13.dp, color = color)
            RunovaText(text, style = RunovaType.label)
        }
        if (actions != null) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { actions() }
    }
}

@Composable
private fun Files(view: ComposerView) {
    if (view.files.isEmpty() && !view.takesFilesAlong) return
    Column(Modifier.padding(horizontal = 12.dp, vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (file in view.files) AttachedFile(file)
        if (view.takesFilesAlong) {
            Row(
                Modifier.padding(8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Spinner(size = 14.dp)
                RunovaText("The files come along…", style = RunovaType.small, color = RunovaTheme.colors.mutedForeground)
            }
        }
    }
}

@Composable
private fun AttachedFile(file: ComposerFileView) {
    val core = LocalCore.current
    val colors = RunovaTheme.colors
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(colors.foreground.copy(alpha = 0.05f))
            .heightIn(min = 52.dp).padding(start = 8.dp, end = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (file.isWaiting) {
            Box(Modifier.size(34.dp), contentAlignment = Alignment.Center) { Spinner() }
        } else {
            RunovaIconTile(iconOf(file.kind), size = 34.dp)
        }
        Column(Modifier.weight(1f)) {
            RunovaText(file.name, style = RunovaType.label, maxLines = 1)
            val size = sizeText(file.size)
            RunovaText(if (file.isWaiting) "$size, on its way" else size, style = RunovaType.caption, color = colors.mutedForeground)
        }
        RoundButton(RunovaIcons.Close, "Take ${file.name} off", isPlain = true) { core.detach(file.key) }
    }
}

/** The signature and the letter it answers, as they go out. */
@Composable
private fun BelowText(view: ComposerView) {
    if (!view.hasKept && !view.hasQuote) return
    val core = LocalCore.current
    val phone = LocalPhone.current
    val paper = paperOf()
    var below by remember { mutableStateOf<Below?>(null) }
    LaunchedEffect(view.from, view.hasKept, view.hasQuote, view.revision, paper) {
        below = try {
            core.below(paper)
        } catch (_: MailException) {
            null
        }
    }
    Column(Modifier.padding(horizontal = 8.dp, vertical = 6.dp)) {
        below?.let { shown ->
            Box(
                // In line with the text above it.
                Modifier.padding(horizontal = if (shown.isWhite) 0.dp else 8.dp).fillMaxWidth().clip(RoundedCornerShape(12.dp))
                    .background(if (shown.isWhite) Color.White else Color.Transparent),
            ) { LocalLetterPage.current(LetterPage(shown.document, false, phone::openLink) {}) }
        }
        if (view.hasQuote) {
            RunovaChip("Leave out the message below", core::removeQuote, Modifier.padding(8.dp), icon = RunovaIcons.Close)
        }
    }
}

private enum class ComposerSheet { ATTACH, MORE, LATER, FROM }

@Composable
private fun ComposerSheets(open: ComposerSheet?, view: ComposerView, onOpen: (ComposerSheet?) -> Unit, onSend: (Long?) -> Unit) {
    val core = LocalCore.current
    val phone = LocalPhone.current
    val times = LocalTimes.current
    val context = LocalContext.current
    val close = { onOpen(null) }
    val run = { what: () -> Unit ->
        close()
        what()
    }
    MailSheet(view.takeIf { open == ComposerSheet.ATTACH }, "Attach", close) {
        SheetRow("Files", { run(phone::pickFiles) }, RunovaIcons.File)
        SheetRow("Photos and videos", { run(phone::pickPhotos) }, RunovaIcons.Image)
        SheetRow("Take a photo", { run(phone::takePhoto) }, RunovaIcons.Camera)
    }
    MailSheet(view.takeIf { open == ComposerSheet.MORE }, "This message", close) {
        SheetRow("Send later", { onOpen(ComposerSheet.LATER) }, RunovaIcons.Clock)
        SheetRow("Throw it away", { run(core::discardDraft) }, RunovaIcons.Trash, isDanger = true)
    }
    MailSheet(view.takeIf { open == ComposerSheet.LATER }, "Send later", close) {
        for ((name, at) in times.later()) SheetRow(name, { run { onSend(at) } }, RunovaIcons.Clock, detail = times.full(at))
        SheetRow("Another time", {
            close()
            val today = java.time.Instant.ofEpochMilli(times.now()).atZone(ZoneId.systemDefault())
            DatePickerDialog(context, { _, year, month, day ->
                TimePickerDialog(context, { _, hour, minute ->
                    val at = times.moment(LocalDate.of(year, month + 1, day), hour, minute)
                    if (at > times.now()) onSend(at)
                }, today.hour, today.minute, DateFormat.is24HourFormat(context)).show()
            }, today.year, today.monthValue - 1, today.dayOfMonth).apply { datePicker.minDate = times.now() }.show()
        }, RunovaIcons.Calendar)
    }
    MailSheet(view.takeIf { open == ComposerSheet.FROM }, "Send from", close) { shown ->
        for (one in shown.identities) {
            SheetRow(one.address, { run { core.setFrom(one.address) } }, detail = one.name, isOn = one.address == shown.from)
        }
    }
}

@Composable
private fun Doubts(doubt: Doubt?) {
    val core = LocalCore.current
    MailDialog(
        doubt,
        title = { if (it == Doubt.NO_SUBJECT) "Send it without a subject?" else "Did you forget the file?" },
        detail = {
            if (it == Doubt.NO_SUBJECT) "People find it more easily with one." else "You write about a file, and none is attached."
        },
        action = "Send it",
        cancel = "Go back",
        kind = ButtonKind.Primary,
        closesFirst = false,
        onDismiss = { core.answerDoubt(false) },
    ) { core.answerDoubt(true) }
}
