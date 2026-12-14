package com.runovahq.mail.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.BadgeTone
import com.runovahq.app.design.ButtonKind
import com.runovahq.app.design.ChipTone
import com.runovahq.app.design.RunovaAvatar
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaChip
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIconTile
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaSkeleton
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import com.runovahq.app.design.runovaGlass
import uniffi.runova_mail.Action
import uniffi.runova_mail.AnswerKind
import uniffi.runova_mail.Can
import uniffi.runova_mail.CardView
import uniffi.runova_mail.FileView
import uniffi.runova_mail.Going
import uniffi.runova_mail.LetterView
import uniffi.runova_mail.MailException
import uniffi.runova_mail.PersonInput
import uniffi.runova_mail.PersonView

/** One letter of a conversation: a line, or all of it. */
@Composable
fun LetterCard(account: String, card: CardView, can: Can) {
    val core = LocalCore.current
    val colors = RunovaTheme.colors
    var isOpen by rememberSaveable(card.id) { mutableStateOf(card.opens) }
    LaunchedEffect(card.opens) { if (card.opens) isOpen = true }
    var person by remember { mutableStateOf<PersonView?>(null) }
    val isDraft = card.going == Going.DRAFT
    val toggle = { if (isDraft) core.editDraft(account, card.id) else isOpen = !isOpen }
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp)
            .runovaGlass(RoundedCornerShape(16.dp)).animateContentSize(tween(220)),
    ) {
        Row(
            Modifier.fillMaxWidth()
                .clickable(role = Role.Button, onClickLabel = if (isDraft) "Go on writing" else if (isOpen) "Fold" else "Open", onClick = toggle)
                .semantics { if (!card.isRead) stateDescription = "Unread" }
                .padding(start = 12.dp, top = 12.dp, bottom = if (isOpen) 2.dp else 12.dp, end = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.clickable(interactionSource = null, indication = null, onClickLabel = "About them") { person = card.from }) {
                RunovaAvatar(card.from.initials, card.from.tone.toInt(), size = 38.dp)
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    RunovaText(
                        if (card.from.isMe) "Me" else card.from.name,
                        Modifier.weight(1f),
                        style = RunovaType.body.copy(fontWeight = FontWeight.SemiBold),
                        maxLines = 1,
                    )
                    if (card.hasFiles && !isOpen) {
                        RunovaIcon(RunovaIcons.Attach, size = 12.dp, color = colors.mutedForeground, label = "Has files")
                    }
                    if (card.isStarred) RunovaIcon(RunovaIcons.Star, size = 11.dp, color = colors.warning, label = "Starred")
                    RunovaText(LocalTimes.current.short(card.at), style = RunovaType.small, color = colors.mutedForeground)
                }
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    card.going?.let { GoingText(it) }
                    RunovaText(
                        if (isOpen) "to ${card.to}" else card.snippet,
                        style = RunovaType.small,
                        color = colors.mutedForeground,
                        maxLines = 1,
                    )
                }
            }
            if (isOpen) LetterMenu(account, card, can) else Box(Modifier.width(8.dp))
        }
        if (isOpen && !isDraft) Opened(account, card) { person = it }
    }
    PersonSheet(account, person) { person = null }
}

/** What the server answered about a letter. */
private sealed interface Read {
    data object Waiting : Read

    class Failed(val text: String) : Read

    class Done(val letter: LetterView) : Read
}

@Composable
private fun Opened(account: String, card: CardView, onPerson: (PersonView) -> Unit) {
    val core = LocalCore.current
    val paper = paperOf()
    var read by remember(card.id) { mutableStateOf<Read>(Read.Waiting) }
    var showsPictures by rememberSaveable(card.id) { mutableStateOf(false) }
    var tries by remember { mutableIntStateOf(0) }
    LaunchedEffect(card.id, card.going, card.problem, showsPictures, paper, tries) {
        read = try {
            Read.Done(core.letter(account, card.id, paper, showsPictures))
        } catch (error: MailException.Refused) {
            Read.Failed(error.text)
        }
    }
    when (val now = read) {
        is Read.Waiting -> Column(
            Modifier.shimmer().padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 20.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) { for (width in listOf(0.95f, 0.85f, 0.9f, 0.5f)) RunovaSkeleton(Modifier.fillMaxWidth(width)) }
        is Read.Failed -> Row(
            Modifier.fillMaxWidth().padding(start = 16.dp, end = 12.dp, top = 8.dp, bottom = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            RunovaText(now.text, Modifier.weight(1f), style = RunovaType.label, color = RunovaTheme.colors.mutedForeground)
            RunovaChip("Try again", { tries += 1 }, icon = RunovaIcons.Refresh)
        }
        is Read.Done -> Letter(account, card, now.letter, onPerson) { always ->
            if (always) core.setPicturesFrom(now.letter.from.address, true)
            showsPictures = true
        }
    }
}

@Composable
private fun Letter(
    account: String,
    card: CardView,
    letter: LetterView,
    onPerson: (PersonView) -> Unit,
    onPictures: (always: Boolean) -> Unit,
) {
    val core = LocalCore.current
    val phone = LocalPhone.current
    val colors = RunovaTheme.colors
    var held by remember { mutableStateOf<String?>(null) }
    val follow = { address: String ->
        if (address.startsWith("mailto:", ignoreCase = true)) core.writeToLink(address) else phone.openLink(address)
    }
    Column(Modifier.fillMaxWidth().padding(bottom = 12.dp)) {
        Details(letter, onPerson)
        card.sendAt?.let { at ->
            Note(RunovaIcons.Clock, "Goes out ${LocalTimes.current.full(at)}.", colors.severityInfo) {
                RunovaChip("Do not send", { core.cancelSending(account, card.id) })
            }
        }
        card.problem?.let { Note(RunovaIcons.Error, "It was not sent. $it", colors.destructive) }
        letter.warning?.let { Note(RunovaIcons.Warning, it, colors.warning) }
        for (failure in letter.failures) {
            Note(RunovaIcons.Error, "${failure.address}: ${failure.text}", colors.destructive)
        }
        if (letter.hasHiddenPictures) Pictures(letter, onPictures)
        Box(
            Modifier.fillMaxWidth().padding(horizontal = if (letter.isWhite) 8.dp else 10.dp)
                .clip(RoundedCornerShape(12.dp)).background(if (letter.isWhite) Color.White else Color.Transparent),
        ) {
            // One that may be a trick says where a link leads before it goes there.
            val onLink: (String) -> Unit = if (letter.warning != null) { address -> held = address } else follow
            LocalLetterPage.current(LetterPage(letter.document, !letter.hasHiddenPictures, onLink) { held = it })
        }
        if (letter.files.isNotEmpty()) Files(account, card.id, letter.files)
        if (letter.isDelivered) {
            Row(
                Modifier.padding(start = 16.dp, top = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                RunovaIcon(RunovaIcons.DoneAll, size = 12.dp, color = colors.success)
                RunovaText("Delivered", style = RunovaType.small, color = colors.mutedForeground)
            }
        }
    }
    MailSheet(held, "This link leads to", { held = null }) { address ->
        RunovaText(address, Modifier.padding(horizontal = 10.dp, vertical = 6.dp), style = RunovaType.mono, maxLines = 6)
        val close = { run: (String) -> Unit ->
            held = null
            run(address)
        }
        SheetRow("Open it", { close(follow) }, RunovaIcons.External)
        SheetRow("Copy the address", { close { phone.copy(it) } }, RunovaIcons.Copy)
    }
}

/** A line that says something about the letter before it is read. */
@Composable
private fun Note(icon: String, text: String, color: Color, action: (@Composable () -> Unit)? = null) {
    Row(
        Modifier.fillMaxWidth().padding(start = 10.dp, end = 10.dp, bottom = 8.dp).clip(RoundedCornerShape(12.dp))
            .background(color.copy(alpha = 0.12f)).padding(start = 12.dp, end = 8.dp, top = 8.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        RunovaIcon(icon, size = 14.dp, color = color)
        RunovaText(text, Modifier.weight(1f), style = RunovaType.small)
        action?.invoke()
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Pictures(letter: LetterView, onShow: (always: Boolean) -> Unit) {
    val colors = RunovaTheme.colors
    Column(
        Modifier.fillMaxWidth().padding(start = 10.dp, end = 10.dp, bottom = 8.dp).clip(RoundedCornerShape(12.dp))
            .background(colors.foreground.copy(alpha = 0.05f)).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        RunovaText(
            "Pictures from the internet are not shown, so the sender does not learn that you read this.",
            style = RunovaType.small,
            color = colors.mutedForeground,
        )
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            RunovaChip("Show them", { onShow(false) }, icon = RunovaIcons.Image, tone = ChipTone.Primary)
            if (letter.warning == null) RunovaChip("Always from ${letter.from.name}", { onShow(true) })
        }
    }
}

/** Everybody it went to, behind a tap. */
@Composable
private fun Details(letter: LetterView, onPerson: (PersonView) -> Unit) {
    var isOpen by rememberSaveable { mutableStateOf(false) }
    val colors = RunovaTheme.colors
    val lines = listOf("From" to listOf(letter.from), "Reply to" to letter.replyTo, "To" to letter.to, "Cc" to letter.cc, "Bcc" to letter.bcc)
    Column(Modifier.fillMaxWidth().padding(start = 62.dp, end = 12.dp, bottom = 8.dp)) {
        RunovaText(
            if (isOpen) "Less" else "Details",
            Modifier.clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button) { isOpen = !isOpen }
                .padding(vertical = 4.dp, horizontal = 2.dp),
            style = RunovaType.small.copy(fontWeight = FontWeight.Medium),
            color = colors.primary,
        )
        AnimatedVisibility(isOpen, enter = expandVertically() + fadeIn(), exit = shrinkVertically() + fadeOut()) {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                for ((title, people) in lines) {
                    if (people.isEmpty()) continue
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        RunovaText(title, Modifier.width(54.dp).padding(top = 6.dp), RunovaType.small, colors.mutedForeground)
                        Column(Modifier.weight(1f)) {
                            for (person in people) {
                                RunovaText(
                                    if (person.name == person.address) person.address else "${person.name} <${person.address}>",
                                    Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp))
                                        .clickable(role = Role.Button) { onPerson(person) }.padding(vertical = 6.dp),
                                    style = RunovaType.small,
                                )
                            }
                        }
                    }
                }
                RunovaText(LocalTimes.current.full(letter.sentAt), Modifier.padding(vertical = 4.dp), RunovaType.small, colors.mutedForeground)
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Files(account: String, message: String, files: List<FileView>) {
    FlowRow(
        Modifier.fillMaxWidth().padding(start = 10.dp, end = 10.dp, top = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) { for (file in files) File(account, message, file) }
}

@Composable
private fun File(account: String, message: String, file: FileView) {
    val core = LocalCore.current
    val phone = LocalPhone.current
    val colors = RunovaTheme.colors
    val asking = rememberAsking()
    var menu by remember { mutableStateOf<FileView?>(null) }
    val fetch = { then: (uniffi.runova_mail.FileOnPhone) -> Unit ->
        menu = null
        asking.ask { then(core.file(account, message, file.index)) }
    }
    Row(
        Modifier.widthIn(max = 260.dp).clip(RoundedCornerShape(14.dp)).background(colors.foreground.copy(alpha = 0.05f))
            .combinedClickable(
                role = Role.Button,
                onLongClickLabel = "Save or share",
                onLongClick = { menu = file },
                onClickLabel = "Open",
                onClick = { fetch(phone::open) },
            )
            .heightIn(min = 52.dp).padding(start = 8.dp, end = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (asking.isBusy) {
            Box(Modifier.size(34.dp), contentAlignment = Alignment.Center) { Spinner() }
        } else {
            RunovaIconTile(iconOf(file.kind), BadgeTone.Primary, size = 34.dp)
        }
        Column(Modifier.weight(1f, fill = false).padding(vertical = 6.dp)) {
            RunovaText(file.name, style = RunovaType.label, maxLines = 1)
            RunovaText(
                asking.problem ?: sizeText(file.size),
                style = RunovaType.caption,
                color = if (asking.problem != null) colors.destructive else colors.mutedForeground,
                maxLines = 2,
            )
        }
        RoundButton(RunovaIcons.More, "More for ${file.name}", isPlain = true) { menu = file }
    }
    MailSheet(menu, file.name, { menu = null }) {
        SheetRow("Open", { fetch(phone::open) }, RunovaIcons.External)
        SheetRow("Save on this phone", { fetch(phone::save) }, RunovaIcons.Download)
        SheetRow("Share", { fetch(phone::share) }, RunovaIcons.Share)
    }
}

/** What can be done to one letter alone. */
@Composable
private fun LetterMenu(account: String, card: CardView, can: Can) {
    val core = LocalCore.current
    val phone = LocalPhone.current
    val asking = rememberAsking()
    var menu by remember { mutableStateOf<CardView?>(null) }
    if (asking.isBusy) {
        Box(Modifier.size(44.dp), contentAlignment = Alignment.Center) { Spinner() }
    } else {
        RoundButton(RunovaIcons.More, "More for this message", isPlain = true) { menu = card }
    }
    MailSheet(menu, "This message", { menu = null }) { shown ->
        val run = { what: () -> Unit ->
            menu = null
            what()
        }
        val act = { action: Action -> run { core.actOnLetter(account, shown.id, action) } }
        val answer = { kind: AnswerKind -> run { core.answer(account, shown.id, kind) } }
        SheetRow("Reply", { answer(AnswerKind.REPLY) }, RunovaIcons.Reply)
        SheetRow("Reply to all", { answer(AnswerKind.REPLY_ALL) }, RunovaIcons.ReplyAll)
        SheetRow("Forward", { answer(AnswerKind.FORWARD) }, RunovaIcons.PassOn)
        if (can.mark) {
            SheetRow("Mark as unread", { act(Action.UNREAD) }, RunovaIcons.Envelope)
            SheetRow(if (shown.isStarred) "Remove the star" else "Star", { act(if (shown.isStarred) Action.UNSTAR else Action.STAR) }, RunovaIcons.Star)
        }
        SheetRow("Save as a file", { run { asking.ask { phone.save(core.original(account, shown.id)) } } }, RunovaIcons.Download)
        if (can.trash) SheetRow("Move to the trash", { act(Action.TRASH) }, RunovaIcons.Trash, isDanger = true)
        if (can.delete) SheetRow("Delete for good", { act(Action.DELETE) }, RunovaIcons.Trash, isDanger = true)
    }
}

/** Somebody, and what there is to do with their address. */
@Composable
fun PersonSheet(account: String, person: PersonView?, onDismiss: () -> Unit) {
    val core = LocalCore.current
    val phone = LocalPhone.current
    var blocking by remember { mutableStateOf<PersonView?>(null) }
    val asking = rememberAsking()
    MailSheet(person, person?.name.orEmpty().ifEmpty { "Address" }, onDismiss) { shown ->
        val run = { what: () -> Unit ->
            onDismiss()
            what()
        }
        Row(
            Modifier.fillMaxWidth().padding(start = 10.dp, end = 10.dp, top = 4.dp, bottom = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            RunovaAvatar(shown.initials, shown.tone.toInt(), size = 48.dp)
            RunovaText(shown.address, style = RunovaType.body, color = RunovaTheme.colors.mutedForeground)
        }
        SheetRow("Write to them", { run { core.write(listOf(PersonInput(shown.name, shown.address)), "", "") } }, RunovaIcons.Edit)
        SheetRow("Show their mail", { run { core.search("from:${shown.address}") } }, RunovaIcons.Search)
        SheetRow("Copy the address", { run { phone.copy(shown.address) } }, RunovaIcons.Copy)
        if (!shown.isMe) SheetRow("Block", { run { blocking = shown } }, RunovaIcons.Ban, isDanger = true)
    }
    MailDialog(
        blocking,
        title = { "Block ${it.address}?" },
        detail = { "What they send from now on goes to spam. You can take that back in the settings." },
        action = "Block",
        onDismiss = { blocking = null },
    ) { asking.ask { core.saveSender(account, it.address, false) } }
}

/** The three ways to go on from the end of a conversation. */
@Composable
fun AnswerBar(account: String, letter: String, modifier: Modifier = Modifier) {
    val core = LocalCore.current
    BoxWithConstraints(modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        // The words matter more than the signs where there is no room for both.
        val sign = { icon: String -> icon.takeIf { maxWidth > 320.dp } }
        Row(Modifier.widthIn(max = 520.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            RunovaButton(
                "Reply", { core.answer(account, letter, AnswerKind.REPLY) }, Modifier.weight(1.1f), ButtonKind.Tint, icon = sign(RunovaIcons.Reply),
            )
            RunovaButton(
                "All", { core.answer(account, letter, AnswerKind.REPLY_ALL) }, Modifier.weight(0.9f), ButtonKind.Soft, icon = sign(RunovaIcons.ReplyAll),
            )
            RunovaButton(
                "Forward", { core.answer(account, letter, AnswerKind.FORWARD) }, Modifier.weight(1.2f), ButtonKind.Soft, icon = sign(RunovaIcons.PassOn),
            )
        }
    }
}
