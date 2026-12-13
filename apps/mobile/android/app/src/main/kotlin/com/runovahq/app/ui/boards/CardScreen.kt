package com.runovahq.app.ui.boards

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.ButtonKind
import com.runovahq.app.design.ChipTone
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaCard
import com.runovahq.app.design.RunovaChip
import com.runovahq.app.design.RunovaEmptyState
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaProgress
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTextArea
import com.runovahq.app.design.RunovaTextField
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import com.runovahq.app.ui.LoadingRows
import uniffi.runova_ffi.AttachmentView
import uniffi.runova_ffi.BoardIntent
import uniffi.runova_ffi.BoardView
import uniffi.runova_ffi.BoardsScreen
import uniffi.runova_ffi.CardFieldView
import uniffi.runova_ffi.CardTileView
import uniffi.runova_ffi.CardView
import uniffi.runova_ffi.CheckItemView
import uniffi.runova_ffi.ChecklistView
import uniffi.runova_ffi.ChoiceView
import uniffi.runova_ffi.CommentView
import uniffi.runova_ffi.PersonChip
import uniffi.runova_ffi.PutAt
import uniffi.runova_ffi.ReactionView

private enum class CardSheet { Menu, Labels, People, Dates, Cover, Move, Copy, Link, Relation, Place, Field, Item, File, History }

/** The open card, over its board or over the list it was found in. */
@Composable
internal fun CardScreen(card: CardView, screen: BoardsScreen, intents: BoardIntents) {
    val colors = RunovaTheme.colors
    val leave = { intents.act(BoardIntent.LeaveCard) }
    BackHandler(onBack = leave)
    val tile = card.tile
    Box(Modifier.fillMaxSize().background(colors.background).holdsTaps()) {
        if (tile == null) {
            Column(Modifier.fillMaxSize()) {
                IconButton(RunovaIcons.Close, "Close the card", Modifier.padding(8.dp), onClick = leave)
                val problem = card.problem
                if (problem == null) LoadingRows() else RunovaEmptyState(RunovaIcons.Boards, "This card can't be shown", problem)
            }
        } else {
            OpenCard(card, tile, screen, intents, leave)
        }
    }
}

@Composable
private fun OpenCard(card: CardView, tile: CardTileView, screen: BoardsScreen, intents: BoardIntents, leave: () -> Unit) {
    val colors = RunovaTheme.colors
    var sheet by remember { mutableStateOf<CardSheet?>(null) }
    var field by remember { mutableStateOf<Long?>(null) }
    var item by remember { mutableStateOf<Long?>(null) }
    var file by remember { mutableStateOf<Long?>(null) }
    val show = { kind: CardSheet -> sheet = kind }
    // Opened from a search or a notice, the card brings its board along.
    val board = screen.board ?: screen.cardBoard
    val people = board?.people?.map { it.person } ?: tile.people
    Column(Modifier.fillMaxSize().imePadding()) {
        Top(card, tile, screen, intents, leave) { show(CardSheet.Menu) }
        LazyColumn(
            Modifier.weight(1f),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(18.dp),
        ) {
            item(key = "title") { Title(card, tile, intents) }
            if (card.canWrite) item(key = "actions") { Actions(card, tile, intents, show) }
            item(key = "facts") { Facts(card, tile, intents, show) }
            card.conflict?.let { conflict ->
                item(key = "conflict") {
                    RunovaCard(Modifier.fillMaxWidth()) {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            RunovaText("Someone else changed the ${if (conflict.title) "title" else "description"} while you were writing", style = RunovaType.labelStrong)
                            SmallTitle("Yours")
                            RunovaText(conflict.mine, style = RunovaType.small)
                            SmallTitle("Theirs")
                            RunovaText(conflict.theirs.ifEmpty { "Empty" }, style = RunovaType.small)
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                RunovaButton("Keep mine", { intents.act(BoardIntent.Resolve(conflict.mine)) }, Modifier.weight(1f))
                                RunovaButton("Keep theirs", { intents.act(BoardIntent.Resolve(null)) }, Modifier.weight(1f), ButtonKind.Soft)
                            }
                        }
                    }
                }
            }
            item(key = "description") { Description(card, intents) }
            if (card.fields.isNotEmpty()) {
                item(key = "fields") {
                    Fields(card, intents) {
                        field = it.field.id
                        sheet = CardSheet.Field
                    }
                }
            }
            items(card.checklists, key = { "check-${it.id}" }) { list ->
                Checklist(list, card.canWrite, intents) {
                    item = it.id
                    sheet = CardSheet.Item
                }
            }
            if (card.attachments.isNotEmpty() || card.uploading != null) {
                item(key = "files") {
                    Files(card, screen.pictures, intents) {
                        file = it.id
                        sheet = CardSheet.File
                    }
                }
            }
            if (card.relations.isNotEmpty()) item(key = "relations") { Relations(card, intents) }
            item(key = "talk") { SectionTitle(RunovaIcons.Comment, "Comments") }
            if (card.comments.isEmpty()) item(key = "quiet") { Quiet("No comments yet.") }
            items(card.comments, key = { "c-${it.id}" }) { Comment(it, screen.reactions, people, card.canWrite, intents) }
            if (card.moreComments) item(key = "more") { RunovaButton("Show older comments", { intents.act(BoardIntent.MoreComments) }, kind = ButtonKind.Soft) }
        }
        if (card.canWrite && !card.archived) Composer(people, intents)
    }
    val close = { sheet = null }
    when (sheet) {
        CardSheet.Menu -> CardMenu(card, tile, intents, show, close)
        CardSheet.Labels -> if (board != null) LabelsSheet(board, screen, intents, tile, close)
        CardSheet.People -> PeoplePicker(people, tile, intents, close)
        CardSheet.Dates -> DatesSheet(card, screen, intents, close)
        CardSheet.Cover -> CoverSheet(card, tile, screen, intents, close)
        CardSheet.Move -> MoveSheet(card, board, screen, intents, close)
        CardSheet.Copy -> CopyCardSheet(card, tile, board, intents, close)
        CardSheet.Link -> LinkSheet(intents, close)
        CardSheet.Relation -> RelationSheet(screen, intents, close)
        CardSheet.Place -> PlaceSheet(card, intents, close)
        CardSheet.Field -> card.fields.firstOrNull { it.field.id == field }?.let { FieldValueSheet(it, intents, close) }
        CardSheet.Item -> card.checklists.firstNotNullOfOrNull { list -> list.items.firstOrNull { it.id == item }?.let { list to it } }
            ?.let { (list, it) -> ItemSheet(it, list, people, intents, close) }
        CardSheet.File -> card.attachments.firstOrNull { it.id == file }?.let { FileSheet(it, card.canWrite, intents, close) }
        CardSheet.History -> HistorySheet(card, intents, close)
        null -> {}
    }
}

@Composable
private fun Top(card: CardView, tile: CardTileView, screen: BoardsScreen, intents: BoardIntents, leave: () -> Unit, onMenu: () -> Unit) {
    val colors = RunovaTheme.colors
    val picture = boardPicture(tile.picture, screen.pictures)
    val covered = picture != null || tile.coverColor != null
    Box(Modifier.fillMaxWidth().height(if (picture != null) 150.dp else if (covered) 84.dp else 52.dp)) {
        if (picture != null) {
            Image(picture, contentDescription = null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        } else {
            tile.coverColor?.let { Box(Modifier.fillMaxSize().background(paintOf(it).solid)) }
        }
        Row(Modifier.fillMaxWidth().padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
            val fill = if (covered) colors.background.copy(alpha = 0.85f) else Color.Transparent
            IconButton(RunovaIcons.Close, "Close the card", fill = fill, onClick = leave)
            Box(Modifier.weight(1f))
            card.buttons.take(2).forEach { button ->
                val paint = paintOf(button.color)
                Box(
                    Modifier.padding(end = 6.dp).clip(CircleShape).background(paint.solid).clickable(role = Role.Button) { intents.act(BoardIntent.PressCardButton(button.id)) }
                        .padding(horizontal = 13.dp, vertical = 9.dp),
                ) { RunovaText(button.name, style = RunovaType.caption, color = paint.ink, maxLines = 1) }
            }
            if (card.canWrite || card.watching) IconButton(RunovaIcons.More, "More about this card", fill = fill, onClick = onMenu)
        }
    }
}

@Composable
private fun Title(card: CardView, tile: CardTileView, intents: BoardIntents) {
    val colors = RunovaTheme.colors
    var editing by remember { mutableStateOf(false) }
    var text by remember { mutableStateOf("") }
    Column(Modifier.padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        if (editing) {
            RunovaTextArea(text, { text = it.replace('\n', ' ') }, "Title", minHeight = 24.dp)
            SaveRow("Save", text.isNotBlank(), {
                if (text.trim() != tile.title) intents.act(BoardIntent.SaveTitle(text))
                editing = false
            }) { editing = false }
        } else {
            Row(verticalAlignment = Alignment.Top) {
                Box(Modifier.padding(end = 2.dp)) {
                    DoneCircle(tile.done, "Done: ${tile.title}", card.canWrite) { intents.act(BoardIntent.CompleteCard(card.id, it)) }
                }
                RunovaText(
                    tile.title,
                    Modifier
                        .weight(1f)
                        .clickable(enabled = card.canWrite, onClickLabel = "Change the title") {
                            text = tile.title
                            editing = true
                        }
                        .padding(vertical = 8.dp)
                        .semantics { heading() },
                    RunovaType.heading.copy(textDecoration = if (tile.done) TextDecoration.LineThrough else null),
                )
            }
        }
        RunovaText(card.about, style = RunovaType.small, color = colors.mutedForeground)
        if (card.archived) {
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(colors.warning.copy(alpha = 0.13f)).padding(start = 12.dp, end = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                RunovaText("This card is archived.", Modifier.weight(1f).padding(vertical = 12.dp), RunovaType.small)
                if (card.canWrite) RunovaButton("Bring it back", { intents.act(BoardIntent.ArchiveCard(card.id, false)) }, kind = ButtonKind.Ghost)
            }
        }
    }
}

/** What people do most with a card, one tap away. */
@Composable
private fun Actions(card: CardView, tile: CardTileView, intents: BoardIntents, show: (CardSheet) -> Unit) {
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        RunovaChip("Move", { show(CardSheet.Move) }, icon = RunovaIcons.Right)
        RunovaChip("Dates", { show(CardSheet.Dates) }, icon = RunovaIcons.Calendar)
        RunovaChip("Labels", { show(CardSheet.Labels) }, icon = RunovaIcons.Tag)
        RunovaChip("People", { show(CardSheet.People) }, icon = RunovaIcons.Team)
        RunovaChip("Checklist", { intents.act(BoardIntent.AddChecklist("Checklist")) }, icon = RunovaIcons.Checklist)
        RunovaChip("File", intents.attach, icon = RunovaIcons.Attach)
        RunovaChip("Link", { show(CardSheet.Link) }, icon = RunovaIcons.Link)
        RunovaChip(
            if (tile.votes > 0u) "Vote ${tile.votes}" else "Vote",
            { intents.act(BoardIntent.VoteCard(!card.voted)) },
            Modifier.semantics { selected = card.voted },
            icon = RunovaIcons.Like,
            tone = if (card.voted) ChipTone.Primary else ChipTone.Soft,
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Facts(card: CardView, tile: CardTileView, intents: BoardIntents, show: (CardSheet) -> Unit) {
    val colors = RunovaTheme.colors
    val links = LocalUriHandler.current
    val change = { kind: CardSheet -> if (card.canWrite) Modifier.clickable(role = Role.Button, onClickLabel = "Change") { show(kind) } else Modifier }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (tile.labels.isNotEmpty()) {
            FlowRow(Modifier.fillMaxWidth().then(change(CardSheet.Labels)), horizontalArrangement = Arrangement.spacedBy(5.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                tile.labels.forEach { LabelPill(it, Modifier.heightIn(min = 22.dp)) }
            }
        }
        if (tile.people.isNotEmpty()) {
            Fact(RunovaIcons.Team, change(CardSheet.People)) {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    tile.people.forEach { person ->
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            PersonDot(person, 24.dp)
                            RunovaText(person.name, style = RunovaType.label)
                        }
                    }
                }
            }
        }
        tile.due?.let { due ->
            Fact(RunovaIcons.Calendar, change(CardSheet.Dates)) {
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    val time = card.dates.dueTime
                    RunovaText(if (time.isEmpty()) due.text else "${due.text}, $time", style = RunovaType.label, color = if (isLate(due.tone)) colors.severityCritical else colors.foreground)
                    val more = listOfNotNull(card.dates.repeatLabel, card.dates.remindLabel?.let { "reminder ${it.replaceFirstChar(Char::lowercase)}" })
                    if (more.isNotEmpty()) RunovaText(more.joinToString(", ").replaceFirstChar(Char::uppercase), style = RunovaType.small, color = colors.mutedForeground)
                }
            }
        }
        if (card.location.isNotEmpty()) {
            Fact(
                RunovaIcons.Place,
                Modifier.clickable(role = Role.Button, onClickLabel = "Show on a map") {
                    runCatching { links.openUri("geo:0,0?q=" + android.net.Uri.encode(card.location)) }
                },
            ) { RunovaText(card.location, style = RunovaType.label) }
        }
    }
}

@Composable
private fun Fact(icon: String, modifier: Modifier, content: @Composable () -> Unit) {
    Row(Modifier.fillMaxWidth().then(modifier).padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        RunovaIcon(icon, size = 15.dp, color = RunovaTheme.colors.mutedForeground)
        content()
    }
}

@Composable
private fun SectionTitle(icon: String, title: String, trailing: (@Composable () -> Unit)? = null) {
    Row(Modifier.fillMaxWidth().heightIn(min = 32.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        RunovaIcon(icon, size = 15.dp, color = RunovaTheme.colors.mutedForeground)
        RunovaText(title, Modifier.weight(1f).semantics { heading() }, RunovaType.labelStrong)
        trailing?.invoke()
    }
}

@Composable
private fun Description(card: CardView, intents: BoardIntents) {
    var editing by remember { mutableStateOf(false) }
    var text by remember { mutableStateOf("") }
    val edit = {
        text = card.description
        editing = true
    }
    if (!editing && card.blocks.isEmpty() && !card.canWrite) return
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SectionTitle(RunovaIcons.Timeline, "Description") {
            if (card.canWrite && !editing && card.blocks.isNotEmpty()) RunovaChip("Edit", edit, Modifier.semantics { contentDescription = "Edit the description" })
        }
        when {
            editing -> {
                RunovaTextArea(text, { text = it }, "What has to be done, and how it is good. **Bold**, lists and links work.", minHeight = 140.dp)
                SaveRow("Save", true, {
                    if (text != card.description) intents.act(BoardIntent.SaveDescription(text))
                    editing = false
                }) { editing = false }
            }
            card.blocks.isEmpty() -> RunovaText(
                "Add a description",
                Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(RunovaTheme.colors.foreground.copy(alpha = 0.05f)).clickable(role = Role.Button, onClick = edit).padding(14.dp),
                RunovaType.body,
                RunovaTheme.colors.mutedForeground,
            )
            else -> RichText(card.blocks)
        }
    }
}

@Composable
private fun Fields(card: CardView, intents: BoardIntents, onEdit: (CardFieldView) -> Unit) {
    val colors = RunovaTheme.colors
    RunovaCard(Modifier.fillMaxWidth(), PaddingValues(4.dp)) {
        Column {
            card.fields.forEach { each ->
                if (each.field.kind == "checkbox") {
                    ToggleRow(each.field.name, null, each.value == "true", card.canWrite) { on ->
                        intents.act(BoardIntent.SetField(each.field.id, if (on) "true" else null))
                    }
                } else {
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clickable(enabled = card.canWrite, role = Role.Button) { onEdit(each) }
                            .heightIn(min = 46.dp)
                            .padding(horizontal = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        RunovaText(each.field.name, Modifier.weight(1f), RunovaType.label, colors.mutedForeground)
                        RunovaText(each.shown ?: "Not set", style = RunovaType.label, color = if (each.shown == null) colors.mutedForeground.copy(alpha = 0.7f) else colors.foreground, maxLines = 1)
                    }
                }
            }
        }
    }
}

@Composable
private fun Checklist(list: ChecklistView, canWrite: Boolean, intents: BoardIntents, onItem: (CheckItemView) -> Unit) {
    val colors = RunovaTheme.colors
    var adding by remember { mutableStateOf("") }
    var renaming by remember { mutableStateOf(false) }
    var name by remember { mutableStateOf("") }
    var hide by remember { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        SectionTitle(RunovaIcons.Checklist, list.name) {
            if (list.items.any { it.done }) RunovaChip(if (hide) "Show done" else "Hide done", { hide = !hide })
            if (canWrite) {
                IconButton(RunovaIcons.Edit, "Rename ${list.name}", ink = colors.mutedForeground) {
                    name = list.name
                    renaming = true
                }
                IconButton(RunovaIcons.Trash, "Delete ${list.name}", ink = colors.mutedForeground) { intents.act(BoardIntent.DeleteChecklist(list.id)) }
            }
        }
        if (renaming) {
            RunovaTextField(name, { name = it }, "Name", label = "Name of the checklist")
            SaveRow("Save", name.isNotBlank(), {
                intents.act(BoardIntent.RenameChecklist(list.id, name))
                renaming = false
            }) { renaming = false }
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            // Green all the way: a full checklist is good news, unlike a full disk.
            Box(Modifier.weight(1f).height(6.dp).clip(CircleShape).background(colors.foreground.copy(alpha = 0.08f))) {
                Box(Modifier.fillMaxWidth(list.percent.toInt() / 100f).height(6.dp).clip(CircleShape).background(colors.success))
            }
            RunovaText(list.progress, style = RunovaType.caption, color = colors.mutedForeground)
        }
        list.items.filter { !hide || !it.done }.forEach { item ->
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                DoneCircle(item.done, item.text, canWrite && !item.saving) { intents.act(BoardIntent.TickItem(item.id, it)) }
                Column(
                    Modifier.weight(1f).clickable(enabled = canWrite && !item.saving, onClickLabel = "Change") { onItem(item) }.padding(vertical = 7.dp),
                    verticalArrangement = Arrangement.spacedBy(3.dp),
                ) {
                    RunovaText(
                        item.text,
                        style = RunovaType.body.copy(textDecoration = if (item.done) TextDecoration.LineThrough else null),
                        color = if (item.done || item.saving) colors.mutedForeground else colors.foreground,
                    )
                    item.due?.let { DuePill(it) }
                }
                item.person?.let { PersonDot(it, 22.dp) }
            }
        }
        if (canWrite) {
            val add = {
                if (adding.isNotBlank()) intents.act(BoardIntent.AddItem(list.id, adding))
                adding = ""
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                RunovaTextField(adding, { adding = it }, "Add an item", Modifier.weight(1f), label = "New item in ${list.name}", onDone = add)
                if (adding.isNotBlank()) IconButton(RunovaIcons.Add, "Add the item", ink = colors.primary, onClick = add)
            }
        }
    }
}

@Composable
private fun Files(card: CardView, pictures: List<String>, intents: BoardIntents, onFile: (AttachmentView) -> Unit) {
    val colors = RunovaTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SectionTitle(RunovaIcons.Attach, "Files and links")
        card.uploading?.let { name -> Quiet("Sending $name…") }
        card.attachments.forEach { file ->
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable(role = Role.Button) { onFile(file) }.padding(4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                val picture = boardPicture(file.picture, pictures)
                Box(Modifier.size(width = 58.dp, height = 44.dp).clip(RoundedCornerShape(9.dp)).background(colors.foreground.copy(alpha = 0.07f)), contentAlignment = Alignment.Center) {
                    if (picture != null) {
                        Image(picture, contentDescription = null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
                    } else {
                        RunovaIcon(if (file.url != null) RunovaIcons.Link else RunovaIcons.File, size = 16.dp, color = colors.mutedForeground)
                    }
                }
                Column(Modifier.weight(1f)) {
                    RunovaText(file.name, style = RunovaType.label, maxLines = 1)
                    RunovaText(file.detail + if (file.isCover) ", the cover" else "", style = RunovaType.small, color = colors.mutedForeground, maxLines = 1)
                }
            }
        }
    }
}

@Composable
private fun Relations(card: CardView, intents: BoardIntents) {
    val colors = RunovaTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        SectionTitle(RunovaIcons.Link, "Linked cards")
        card.relations.forEach { relation ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f).clickable(role = Role.Button) { intents.act(BoardIntent.OpenCard(relation.cardId)) }.padding(vertical = 7.dp, horizontal = 4.dp)) {
                    RunovaText("${relation.kind} ${relation.title}", style = RunovaType.label.copy(textDecoration = if (relation.done) TextDecoration.LineThrough else null), maxLines = 2)
                    RunovaText(relation.detail, style = RunovaType.small, color = colors.mutedForeground, maxLines = 1)
                }
                if (card.canWrite) IconButton(RunovaIcons.Close, "Unlink ${relation.title}", ink = colors.mutedForeground) { intents.act(BoardIntent.Unrelate(relation.cardId)) }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Comment(comment: CommentView, all: List<ReactionView>, people: List<PersonChip>, canWrite: Boolean, intents: BoardIntents) {
    val colors = RunovaTheme.colors
    var editing by remember { mutableStateOf(false) }
    var text by remember { mutableStateOf("") }
    var reacting by remember { mutableStateOf(false) }
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        PersonDot(comment.author, 30.dp)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(5.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                RunovaText(comment.author.name, style = RunovaType.labelStrong, maxLines = 1)
                RunovaText(comment.`when`, Modifier.weight(1f), RunovaType.caption, colors.mutedForeground, maxLines = 1)
            }
            if (editing) {
                RunovaTextArea(text, { text = it }, "Comment", minHeight = 60.dp)
                Mentions(text, people, intents) { text = it }
                SaveRow("Save", text.isNotBlank(), {
                    intents.act(BoardIntent.EditComment(comment.id, text))
                    editing = false
                }) { editing = false }
            } else {
                Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(4.dp, 14.dp, 14.dp, 14.dp)).background(colors.foreground.copy(alpha = 0.05f)).padding(horizontal = 12.dp, vertical = 10.dp)) {
                    RichText(comment.blocks)
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                    comment.reactions.forEach { reaction ->
                        Reaction("${reaction.emoji} ${reaction.count}", "${reaction.label}, ${reaction.count}", reaction.mine) {
                            intents.act(BoardIntent.React(comment.id, reaction.name, !reaction.mine))
                        }
                    }
                    if (canWrite && !comment.saving) {
                        IconButton(RunovaIcons.Face, "React", ink = colors.mutedForeground) { reacting = !reacting }
                        if (comment.canEdit) {
                            IconButton(RunovaIcons.Edit, "Change the comment", ink = colors.mutedForeground) {
                                text = comment.text
                                editing = true
                            }
                        }
                        if (comment.canDelete) IconButton(RunovaIcons.Trash, "Delete the comment", ink = colors.mutedForeground) { intents.act(BoardIntent.DeleteComment(comment.id)) }
                    }
                }
                if (reacting) {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        all.forEach { reaction ->
                            val mine = comment.reactions.any { it.name == reaction.name && it.mine }
                            Reaction(reaction.emoji, reaction.label, mine) {
                                intents.act(BoardIntent.React(comment.id, reaction.name, !mine))
                                reacting = false
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Reaction(text: String, label: String, mine: Boolean, onClick: () -> Unit) {
    val colors = RunovaTheme.colors
    Box(
        Modifier
            .clip(CircleShape)
            .background(if (mine) colors.primary.copy(alpha = 0.16f) else colors.foreground.copy(alpha = 0.06f))
            .border(1.dp, if (mine) colors.primary.copy(alpha = 0.5f) else Color.Transparent, CircleShape)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics {
                contentDescription = label
                selected = mine
            }
            .padding(horizontal = 11.dp, vertical = 7.dp),
    ) { RunovaText(text, Modifier.clearAndSetSemantics {}, RunovaType.label) }
}

/** People to name while an `@` is being written. */
@Composable
private fun Mentions(text: String, people: List<PersonChip>, intents: BoardIntents, onText: (String) -> Unit) {
    val found = remember(text, people) { if ('@' in text) intents.mentions(text, people) else emptyList() }
    if (found.isEmpty()) return
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        found.forEach { person ->
            RunovaChip(person.name, { onText(text.substringBeforeLast('@') + "@${person.name} ") }, Modifier.semantics { contentDescription = "Name ${person.name}" })
        }
    }
}

@Composable
private fun Composer(people: List<PersonChip>, intents: BoardIntents) {
    val colors = RunovaTheme.colors
    var text by remember { mutableStateOf("") }
    Column(
        Modifier.fillMaxWidth().background(colors.popover).border(1.dp, colors.foreground.copy(alpha = 0.08f)).padding(horizontal = 12.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Mentions(text, people, intents) { text = it }
        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            RunovaTextArea(text, { text = it }, "Write a comment", Modifier.weight(1f).heightIn(max = 160.dp), minHeight = 18.dp)
            IconButton(
                RunovaIcons.Send,
                "Send the comment",
                ink = if (text.isBlank()) colors.mutedForeground else colors.primaryForeground,
                fill = if (text.isBlank()) Color.Transparent else colors.primary,
            ) {
                if (text.isNotBlank()) intents.act(BoardIntent.AddComment(text))
                text = ""
            }
        }
    }
}

// ---- Sheets

@Composable
private fun CardMenu(card: CardView, tile: CardTileView, intents: BoardIntents, show: (CardSheet) -> Unit, close: () -> Unit) {
    val act = { intent: BoardIntent ->
        intents.act(intent)
        close()
    }
    Sheet("This card", close) {
        ToggleRow("Watch", "Be told about comments and changes.", card.watching) { intents.act(BoardIntent.WatchCard(it)) }
        if (card.canWrite) {
            MenuRow("Cover", RunovaIcons.Image) { show(CardSheet.Cover) }
            MenuRow("Place", RunovaIcons.Place, card.location.ifEmpty { null }) { show(CardSheet.Place) }
            MenuRow("Link another card", RunovaIcons.Link) { show(CardSheet.Relation) }
            MenuRow("Copy", RunovaIcons.Copy) { show(CardSheet.Copy) }
            ToggleRow("Template", "Copies of it are plain cards. Nobody is reminded of it.", tile.template) { intents.act(BoardIntent.SetCardTemplate(it)) }
        }
        MenuRow("Activity", RunovaIcons.History) {
            intents.act(BoardIntent.ShowCardHistory(true))
            show(CardSheet.History)
        }
        if (card.canWrite) {
            if (card.archived) {
                MenuRow("Bring it back", RunovaIcons.Undo) { act(BoardIntent.ArchiveCard(card.id, false)) }
                MenuRow("Delete the card", RunovaIcons.Trash, danger = true) { act(BoardIntent.DeleteCard(card.id)) }
            } else {
                MenuRow("Archive the card", RunovaIcons.Stash, danger = true) { act(BoardIntent.ArchiveCard(card.id, true)) }
            }
        }
    }
}

@Composable
private fun PeoplePicker(people: List<PersonChip>, tile: CardTileView, intents: BoardIntents, close: () -> Unit) {
    Sheet("People on it", close) {
        people.forEach { person ->
            val on = tile.people.any { it.id == person.id }
            MenuRow(person.name, picked = on, leading = { PersonDot(person, 30.dp) }) { intents.act(BoardIntent.AssignCard(tile.id, person.id, !on)) }
        }
    }
}

/** "Dec 13" of "2026-12-13". */
private fun dayName(date: String): String =
    runCatching { java.time.LocalDate.parse(date).format(java.time.format.DateTimeFormatter.ofPattern("MMM d", java.util.Locale.ENGLISH)) }.getOrDefault("")

@Composable
private fun DatesSheet(card: CardView, screen: BoardsScreen, intents: BoardIntents, close: () -> Unit) {
    val colors = RunovaTheme.colors
    val dates = card.dates
    var due by remember { mutableStateOf(dates.dueDate) }
    var time by remember { mutableStateOf(dates.dueTime.ifEmpty { "17:00" }) }
    var start by remember { mutableStateOf(dates.startDate) }
    var remind by remember { mutableStateOf(dates.remindMinutes) }
    var repeat by remember { mutableStateOf(dates.repeatUnit) }
    var every by remember { mutableStateOf(dates.repeatEvery.toInt()) }
    var picking by remember { mutableStateOf("due") }
    val save = { withDue: String, withStart: String ->
        intents.act(BoardIntent.SetDates(withStart, withDue, time, remind, repeat, every.toUInt()))
        close()
    }
    Sheet("Dates", close) {
        ChoiceChips(
            listOf(ChoiceView("due", "Due ${dayName(due)}".trim(), null, ""), ChoiceView("start", "Start ${dayName(start)}".trim(), null, "")),
            picking,
        ) { picking = it }
        if (picking == "due") DayPicker(due, { due = it }) else DayPicker(start, { start = it })
        if (picking == "start" && start.isNotEmpty()) RunovaButton("No start date", { start = "" }, kind = ButtonKind.Ghost)
        if (due.isNotEmpty()) {
            SmallTitle("Time")
            TimePicker(time) { time = it }
            SmallTitle("Remind people on the card")
            ChoiceChips(listOf(ChoiceView("", "No reminder", null, "")) + screen.reminders, remind?.toString().orEmpty()) { remind = it.toLongOrNull() }
            SmallTitle("Repeat")
            ChoiceChips(listOf(ChoiceView("", "Does not repeat", null, "")) + screen.repeats, repeat.orEmpty()) { repeat = it.ifEmpty { null } }
            if (repeat != null && repeat != "weekday") {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    RunovaText("Every", style = RunovaType.label, color = colors.mutedForeground)
                    IconButton(RunovaIcons.Minus, "Less often") { every = (every - 1).coerceAtLeast(1) }
                    RunovaText("$every", style = RunovaType.title)
                    IconButton(RunovaIcons.Add, "More often") { every = (every + 1).coerceAtMost(99) }
                    RunovaText("$repeat${if (every == 1) "" else "s"}", style = RunovaType.label, color = colors.mutedForeground)
                }
            }
        }
        Row(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            RunovaButton("Save", { save(due, start) }, Modifier.weight(1f), enabled = due.isNotEmpty() || start.isNotEmpty())
            if (dates.dueDate.isNotEmpty() || dates.startDate.isNotEmpty()) RunovaButton("Remove the dates", { save("", "") }, Modifier.weight(1f), ButtonKind.Soft)
        }
    }
}

@Composable
private fun CoverSheet(card: CardView, tile: CardTileView, screen: BoardsScreen, intents: BoardIntents, close: () -> Unit) {
    Sheet("Cover", close) {
        ColorDots(screen.colors, tile.coverColor, { intents.act(BoardIntent.SetCover(it)) }, none = "No cover")
        val pictures = card.attachments.filter { it.picture != null }
        if (pictures.isEmpty()) Quiet("A picture among the files of the card can be its cover too.") else SmallTitle("A picture of this card")
        pictures.forEach { file -> MenuRow(file.name, RunovaIcons.Image, picked = file.isCover) { intents.act(BoardIntent.SetCoverFile(file.id)) } }
    }
}

@Composable
private fun MoveSheet(card: CardView, board: BoardView?, screen: BoardsScreen, intents: BoardIntents, close: () -> Unit) {
    var elsewhere by remember { mutableStateOf(false) }
    var other by remember { mutableStateOf<Long?>(null) }
    val act = { intent: BoardIntent ->
        intents.act(intent)
        close()
    }
    Sheet(if (elsewhere) "Move to another board" else "Move to", close) {
        val to = other
        when {
            to != null -> ListsOf(to, screen, intents) { act(BoardIntent.MoveCardToBoard(card.id, it)) }
            elsewhere -> OtherBoards(board, screen) { other = it }
            else -> {
                board?.lists?.forEach { list ->
                    val here = list.id == card.listId
                    MenuRow(
                        list.name,
                        detail = if (here) "It is here now" else null,
                        picked = here,
                        trailing = {
                            IconButton(RunovaIcons.Up, "To the top of ${list.name}") { act(BoardIntent.MoveCard(card.id, list.id, PutAt.Top)) }
                            IconButton(RunovaIcons.Down, "To the bottom of ${list.name}") { act(BoardIntent.MoveCard(card.id, list.id, PutAt.Bottom)) }
                        },
                    ) { act(BoardIntent.MoveCard(card.id, list.id, PutAt.Top)) }
                }
                MenuRow("Another board", RunovaIcons.External) { elsewhere = true }
            }
        }
    }
}

@Composable
private fun CopyCardSheet(card: CardView, tile: CardTileView, board: BoardView?, intents: BoardIntents, close: () -> Unit) {
    var title by remember { mutableStateOf(tile.title) }
    var list by remember { mutableStateOf(card.listId) }
    Sheet("Copy the card", close) {
        RunovaTextField(title, { title = it }, "Title", label = "Title of the copy")
        SmallTitle("In the list")
        ChoiceChips(board?.lists.orEmpty().map { ChoiceView(it.id.toString(), it.name, null, "") }, list.toString()) { list = it.toLong() }
        Quiet("Labels, people, checklists and files come along. Comments stay here.")
        RunovaButton("Make the copy", {
            intents.act(BoardIntent.CopyCard(card.id, title, list))
            close()
        }, Modifier.fillMaxWidth(), enabled = title.isNotBlank())
    }
}

@Composable
private fun LinkSheet(intents: BoardIntents, close: () -> Unit) {
    var url by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    Sheet("Add a link", close) {
        RunovaTextField(url, { url = it }, "https://example.com/brief", label = "Address")
        RunovaTextField(name, { name = it }, "What it is (optional)")
        RunovaButton("Add the link", {
            intents.act(BoardIntent.AddLink(url, name))
            close()
        }, Modifier.fillMaxWidth(), enabled = url.isNotBlank())
    }
}

private val Kinds = listOf(
    ChoiceView("relates", "Goes with", null, ""),
    ChoiceView("blocks", "Blocks", null, ""),
    ChoiceView("blocked-by", "Is blocked by", null, ""),
)

@Composable
private fun RelationSheet(screen: BoardsScreen, intents: BoardIntents, close: () -> Unit) {
    var kind by remember { mutableStateOf("relates") }
    var query by remember { mutableStateOf("") }
    Sheet("Link another card", close) {
        SmallTitle("This card")
        ChoiceChips(Kinds, kind) { kind = it }
        RunovaTextField(query, {
            query = it
            intents.act(BoardIntent.FindCards(it))
        }, "Find a card", icon = RunovaIcons.Search)
        screen.found.forEach { row ->
            MenuRow(row.title, detail = row.detail) {
                intents.act(BoardIntent.Relate(row.cardId, kind))
                close()
            }
        }
        if (query.isNotBlank() && screen.found.isEmpty()) Quiet("No cards found.")
    }
}

@Composable
private fun PlaceSheet(card: CardView, intents: BoardIntents, close: () -> Unit) {
    var text by remember { mutableStateOf(card.location) }
    Sheet("Place", close) {
        RunovaTextField(text, { text = it }, "Address or name of a place")
        RunovaButton("Save", {
            intents.act(BoardIntent.SetLocation(text))
            close()
        }, Modifier.fillMaxWidth())
    }
}

@Composable
private fun FieldValueSheet(each: CardFieldView, intents: BoardIntents, close: () -> Unit) {
    var text by remember { mutableStateOf(each.value) }
    val save = { value: String? ->
        intents.act(BoardIntent.SetField(each.field.id, value))
        close()
    }
    Sheet(each.field.name, close) {
        when (each.field.kind) {
            "select" -> {
                each.field.options.forEach { option ->
                    MenuRow(option.label, picked = option.value == each.value, leading = { Box(Modifier.size(12.dp).clip(CircleShape).background(paintOf(option.color).solid)) }) { save(option.value) }
                }
            }
            "date" -> DayPicker(text, { save(it) })
            else -> {
                RunovaTextField(
                    text,
                    { typed -> text = if (each.field.kind == "number") typed.filter { it.isDigit() || it == '.' || it == '-' } else typed },
                    if (each.field.kind == "number") "0" else "Text",
                    label = each.field.name,
                )
                RunovaButton("Save", { save(text.trim()) }, Modifier.fillMaxWidth())
            }
        }
        if (each.value.isNotEmpty()) RunovaButton("Clear", { save(null) }, kind = ButtonKind.Ghost)
    }
}

@Composable
private fun ItemSheet(item: CheckItemView, list: ChecklistView, people: List<PersonChip>, intents: BoardIntents, close: () -> Unit) {
    var text by remember { mutableStateOf(item.text) }
    var dating by remember { mutableStateOf(false) }
    val at = list.items.indexOfFirst { it.id == item.id }
    val act = { intent: BoardIntent ->
        intents.act(intent)
        close()
    }
    Sheet("Checklist item", close) {
        RunovaTextField(text, { text = it }, "What has to be done")
        if (text.trim() != item.text) RunovaButton("Save", { act(BoardIntent.EditItem(item.id, text)) }, enabled = text.isNotBlank())
        MenuRow("Due", RunovaIcons.Calendar, item.due?.let { "${it.text}, ${item.dueTime}" } ?: "No date") { dating = !dating }
        if (dating) {
            DayPicker(item.dueDate, { act(BoardIntent.DateItem(item.id, it, item.dueTime.ifEmpty { "17:00" })) })
            if (item.dueDate.isNotEmpty()) RunovaButton("No date", { act(BoardIntent.DateItem(item.id, "", "")) }, kind = ButtonKind.Ghost)
        }
        SmallTitle("Who does it")
        MenuRow("Nobody in particular", picked = item.person == null) { act(BoardIntent.AssignItem(item.id, null)) }
        people.forEach { person ->
            MenuRow(person.name, picked = item.person?.id == person.id, leading = { PersonDot(person, 26.dp) }) { act(BoardIntent.AssignItem(item.id, person.id)) }
        }
        SmallTitle("The item")
        if (at > 0) {
            val before = list.items.getOrNull(at - 2)
            MenuRow("Move up", RunovaIcons.Up) { intents.act(BoardIntent.MoveItem(item.id, if (before == null) PutAt.Top else PutAt.After(before.id))) }
        }
        list.items.getOrNull(at + 1)?.let { next -> MenuRow("Move down", RunovaIcons.Down) { intents.act(BoardIntent.MoveItem(item.id, PutAt.After(next.id))) } }
        MenuRow("Make it a card", RunovaIcons.Boards) { act(BoardIntent.ItemToCard(item.id)) }
        MenuRow("Delete", RunovaIcons.Trash, danger = true) { act(BoardIntent.DeleteItem(item.id)) }
    }
}

@Composable
private fun FileSheet(file: AttachmentView, canWrite: Boolean, intents: BoardIntents, close: () -> Unit) {
    val links = LocalUriHandler.current
    var name by remember { mutableStateOf(file.name) }
    val act = { intent: BoardIntent ->
        intents.act(intent)
        close()
    }
    Sheet(file.name, close) {
        val url = file.url
        if (url != null) {
            RunovaButton("Open the link", {
                runCatching { links.openUri(url) }
                close()
            }, Modifier.fillMaxWidth(), icon = RunovaIcons.External)
        } else {
            RunovaButton("Open or save", { act(BoardIntent.FetchAttachment(file.id)) }, Modifier.fillMaxWidth(), icon = RunovaIcons.Download)
        }
        RunovaText(url ?: file.detail, style = RunovaType.small, color = RunovaTheme.colors.mutedForeground)
        if (canWrite) {
            RunovaTextField(name, { name = it }, "Name", label = "Name of the file")
            if (name.trim() != file.name) RunovaButton("Save the name", { act(BoardIntent.RenameAttachment(file.id, name)) }, enabled = name.isNotBlank())
            if (file.picture != null) {
                MenuRow(if (file.isCover) "Not the cover any more" else "Make it the cover", RunovaIcons.Image) {
                    act(if (file.isCover) BoardIntent.SetCover(null) else BoardIntent.SetCoverFile(file.id))
                }
            }
            MenuRow("Remove from the card", RunovaIcons.Trash, danger = true) { act(BoardIntent.DeleteAttachment(file.id)) }
        }
    }
}

@Composable
private fun HistorySheet(card: CardView, intents: BoardIntents, close: () -> Unit) {
    val done = {
        intents.act(BoardIntent.ShowCardHistory(false))
        close()
    }
    Sheet("Activity", done) {
        val history = card.history
        if (history == null || history.entries.isEmpty()) Quiet(if (history?.loading != false) "Reading…" else "Nothing yet.")
        history?.entries?.forEach { HistoryRow(it) }
        if (history?.more == true) RunovaButton("Show more", { intents.act(BoardIntent.ShowCardHistory(true)) }, kind = ButtonKind.Soft, enabled = !history.loading)
    }
}
