package com.runovahq.app.ui.boards

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.ButtonKind
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTextArea
import com.runovahq.app.design.RunovaTextField
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaToggle
import com.runovahq.app.design.RunovaType
import uniffi.runova_ffi.BoardFieldView
import uniffi.runova_ffi.BoardFilter
import uniffi.runova_ffi.BoardIntent
import uniffi.runova_ffi.BoardListView
import uniffi.runova_ffi.BoardPanel
import uniffi.runova_ffi.BoardPersonView
import uniffi.runova_ffi.BoardView
import uniffi.runova_ffi.BoardsScreen
import uniffi.runova_ffi.ChoiceView
import uniffi.runova_ffi.DueFilter
import uniffi.runova_ffi.LabelView
import uniffi.runova_ffi.PutAt

@Composable
internal fun ToggleRow(title: String, detail: String?, on: Boolean, enabled: Boolean = true, onChange: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Column(Modifier.weight(1f)) {
            RunovaText(title, style = RunovaType.label)
            if (detail != null) RunovaText(detail, style = RunovaType.small, color = RunovaTheme.colors.mutedForeground)
        }
        RunovaToggle(on, onChange, title, enabled = enabled)
    }
}

/** Everything about the board itself. What a person may not do is not there. */
@Composable
internal fun BoardMenuSheet(board: BoardView, screen: BoardsScreen, intents: BoardIntents, show: (BoardSheet?) -> Unit) {
    val panel = { which: BoardPanel ->
        intents.act(BoardIntent.ShowPanel(which))
        show(null)
    }
    Sheet(board.name, { show(null) }) {
        if (board.description.isNotBlank()) RunovaText(board.description, Modifier.padding(horizontal = 10.dp), RunovaType.small, RunovaTheme.colors.mutedForeground)
        board.buttons.forEach { button ->
            MenuRow(button.name, RunovaIcons.Bolt, "A button of this board") {
                intents.act(BoardIntent.PressBoardButton(button.id))
                show(null)
            }
        }
        ToggleRow("Watch this board", "Be told when cards are made, moved or done.", board.watching) { intents.act(BoardIntent.WatchBoard(it)) }
        if (board.canManage) MenuRow("Name, look and who can see it", RunovaIcons.Edit) { show(BoardSheet.Details) }
        MenuRow("People", RunovaIcons.Team, if (board.private) "Only those added" else "Everyone in ${board.team}") { show(BoardSheet.People) }
        if (board.canWrite) {
            MenuRow("Labels", RunovaIcons.Tag) { show(BoardSheet.Labels) }
            MenuRow("Fields", RunovaIcons.Sliders) { show(BoardSheet.Fields) }
        }
        MenuRow("Automation", RunovaIcons.Bolt) { panel(BoardPanel.RULES) }
        MenuRow("Activity", RunovaIcons.History) { panel(BoardPanel.ACTIVITY) }
        MenuRow("Archive", RunovaIcons.Stash) { panel(BoardPanel.ARCHIVE) }
        if (board.canManage) MenuRow("Share with a link", RunovaIcons.Share, if (board.shared) "On" else "Off") { panel(BoardPanel.SHARE) }
        MenuRow("Copy the board", RunovaIcons.Copy) { show(BoardSheet.Copy) }
        MenuRow("Export as JSON", RunovaIcons.Download, "Everything on it, to bring in elsewhere") {
            intents.act(BoardIntent.ExportBoard(false))
            show(null)
        }
        MenuRow("Export as CSV", RunovaIcons.Table, "A row for each card, for a spreadsheet") {
            intents.act(BoardIntent.ExportBoard(true))
            show(null)
        }
        if (board.canManage && !board.closed) {
            MenuRow("Close the board", RunovaIcons.Ban, danger = true) {
                intents.act(BoardIntent.CloseBoard)
                show(null)
            }
        }
        if (board.canManage && board.closed) {
            MenuRow("Delete the board", RunovaIcons.Trash, danger = true) { intents.act(BoardIntent.DeleteBoard(board.id)) }
        }
        if (screen.busy) Quiet("One moment…")
    }
}

private val Dues = listOf(
    DueFilter.OVERDUE to "Overdue",
    DueFilter.DAY to "By tomorrow",
    DueFilter.WEEK to "Within a week",
    DueFilter.MONTH to "Within a month",
    DueFilter.NONE to "No date",
)

@Composable
internal fun FilterSheet(board: BoardView, intents: BoardIntents, onClose: () -> Unit) {
    val filter = board.filter
    val set = { next: BoardFilter -> intents.act(BoardIntent.Filter(next)) }
    var text by remember { mutableStateOf(filter.text) }
    fun List<Long>.toggled(id: Long) = if (id in this) this - id else this + id
    Sheet("Filter", onClose) {
        RunovaTextField(
            text,
            {
                text = it
                set(filter.copy(text = it))
            },
            "Words in the title",
            icon = RunovaIcons.Search,
        )
        SmallTitle("Labels")
        if (board.labels.isEmpty()) Quiet("This board has no labels yet.")
        board.labels.forEach { label ->
            LabelRow(label, label.id in filter.labelIds) { set(filter.copy(labelIds = filter.labelIds.toggled(label.id))) }
        }
        SmallTitle("People")
        MenuRow("Nobody", RunovaIcons.Account, picked = 0L in filter.memberIds) { set(filter.copy(memberIds = filter.memberIds.toggled(0))) }
        board.people.forEach { person ->
            MenuRow(person.person.name, picked = person.person.id in filter.memberIds, leading = { PersonDot(person.person, 26.dp) }) {
                set(filter.copy(memberIds = filter.memberIds.toggled(person.person.id)))
            }
        }
        SmallTitle("Due")
        ChoiceChips(Dues.map { ChoiceView(it.first.name, it.second, null, "") }, filter.due?.name) { name ->
            val due = DueFilter.valueOf(name)
            set(filter.copy(due = if (filter.due == due) null else due))
        }
        SmallTitle("Done")
        ChoiceChips(listOf(ChoiceView("open", "Not done", null, ""), ChoiceView("done", "Done", null, "")), filter.done?.let { if (it) "done" else "open" }) { name ->
            val done = name == "done"
            set(filter.copy(done = if (filter.done == done) null else done))
        }
        Row(Modifier.padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            RunovaButton(
                "Clear",
                {
                    text = ""
                    set(BoardFilter("", emptyList(), emptyList(), null, null))
                },
                Modifier.weight(1f),
                ButtonKind.Soft,
                enabled = board.filterCount > 0u,
            )
            RunovaButton(board.shownLabel ?: "Show all", onClose, Modifier.weight(1f))
        }
    }
}

@Composable
internal fun LabelRow(label: LabelView, picked: Boolean?, trailing: (@Composable () -> Unit)? = null, onClick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = onClick)
            .then(if (picked != null) Modifier.semantics { selected = picked } else Modifier)
            .padding(horizontal = 8.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(Modifier.weight(1f)) { LabelPill(label, Modifier.padding(vertical = 4.dp)) }
        if (picked == true) RunovaIcon(RunovaIcons.Check, size = 14.dp, color = RunovaTheme.colors.primary)
        trailing?.invoke()
    }
}

/** The board's name, background and who can see it. */
@Composable
internal fun DetailsSheet(board: BoardView, screen: BoardsScreen, intents: BoardIntents, onClose: () -> Unit) {
    var name by remember { mutableStateOf(board.name) }
    var about by remember { mutableStateOf(board.description) }
    val changed = name.trim() != board.name || about.trim() != board.description
    Sheet("This board", onClose) {
        RunovaTextField(name, { name = it }, "Name", label = "Name of the board")
        RunovaTextArea(about, { about = it }, "What the board is for", minHeight = 64.dp)
        if (changed) RunovaButton("Save", { intents.act(BoardIntent.EditBoard(name, about)) }, enabled = name.isNotBlank())
        PrivateRow(board.private) { intents.act(BoardIntent.SetPrivate(it)) }
        ToggleRow("Template", "For copying: nothing on it reminds anyone or runs by itself.", board.template) { intents.act(BoardIntent.SetTemplate(it)) }
        SmallTitle("Background")
        BackgroundTiles(screen.backgrounds, if (board.picture == null) board.background else "") { intents.act(BoardIntent.SetBackground(it)) }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            RunovaButton(if (screen.busy) "Sending…" else "Use a picture", intents.pickBackground, kind = ButtonKind.Soft, enabled = !screen.busy, icon = RunovaIcons.Image)
            if (board.picture != null) RunovaButton("Take it off", { intents.act(BoardIntent.RemovePicture) }, kind = ButtonKind.Ghost)
        }
    }
}

private val Roles = listOf(
    Triple<String?, String, String>("admin", "Manages the board", "Settings, people and rules too"),
    Triple("member", "Works on it", "Cards, lists and labels"),
    Triple("viewer", "Looks", "Reads everything and changes nothing"),
)

@Composable
internal fun PeopleSheet(board: BoardView, intents: BoardIntents, onClose: () -> Unit) {
    var changing by remember { mutableStateOf<BoardPersonView?>(null) }
    Sheet("People", onClose) {
        RunovaText(
            if (board.private) "Only those with a role here can open it, whatever they are in the team."
            else "Everyone in ${board.team} can open it. A role here gives someone more, or less.",
            Modifier.padding(horizontal = 4.dp),
            RunovaType.small,
            RunovaTheme.colors.mutedForeground,
        )
        board.people.forEach { each ->
            MenuRow(
                each.person.name,
                detail = each.role,
                leading = { PersonDot(each.person, 32.dp) },
                trailing = if (board.canManage) {
                    { RunovaIcon(RunovaIcons.Forward, size = 11.dp, color = RunovaTheme.colors.mutedForeground) }
                } else {
                    null
                },
            ) { if (board.canManage) changing = each }
        }
    }
    changing?.let { who ->
        Sheet(who.person.name, { changing = null }) {
            Roles.forEach { (role, title, detail) ->
                MenuRow(title, detail = detail, picked = who.boardRole == role) {
                    intents.act(BoardIntent.SetMember(who.person.id, role))
                    changing = null
                }
            }
            if (who.boardRole != null) {
                MenuRow("Take off the board", RunovaIcons.Minus, if (board.private) "They can not open it any more" else "Back to what the team gives them", danger = true) {
                    intents.act(BoardIntent.SetMember(who.person.id, null))
                    changing = null
                }
            }
        }
    }
}

/** The labels of a board, and which of them a card has when there is one. */
@Composable
internal fun LabelsSheet(board: BoardView, screen: BoardsScreen, intents: BoardIntents, card: uniffi.runova_ffi.CardTileView?, onClose: () -> Unit) {
    var editing by remember { mutableStateOf<LabelView?>(null) }
    var making by remember { mutableStateOf(false) }
    Sheet("Labels", onClose) {
        board.labels.forEach { label ->
            val on = card?.labels?.any { it.id == label.id }
            LabelRow(label, on, trailing = { IconButton(RunovaIcons.Edit, "Change ${label.name}", ink = RunovaTheme.colors.mutedForeground) { editing = label } }) {
                if (card != null) intents.act(BoardIntent.LabelCard(card.id, label.id, on != true)) else editing = label
            }
        }
        if (board.labels.isEmpty()) Quiet("Labels sort cards by color: what kind of work it is, or how pressing.")
        RunovaButton("New label", { making = true }, Modifier.fillMaxWidth(), ButtonKind.Soft, icon = RunovaIcons.Add)
    }
    val label = editing
    if (label != null || making) {
        var name by remember { mutableStateOf(label?.ownName.orEmpty()) }
        var color by remember { mutableStateOf(label?.color ?: "green") }
        val done = {
            editing = null
            making = false
        }
        Sheet(if (label == null) "New label" else "Change the label", done) {
            RunovaTextField(name, { name = it }, "Design", label = "Name of the label")
            ColorDots(screen.colors, color, { color = it ?: color })
            RunovaButton(
                "Save",
                {
                    intents.act(if (label == null) BoardIntent.AddLabel(name, color) else BoardIntent.EditLabel(label.id, name, color))
                    done()
                },
                Modifier.fillMaxWidth(),
            )
            if (label != null) {
                MenuRow("Delete the label", RunovaIcons.Trash, danger = true) {
                    intents.act(BoardIntent.DeleteLabel(label.id))
                    done()
                }
            }
        }
    }
}

@Composable
internal fun FieldsSheet(board: BoardView, screen: BoardsScreen, intents: BoardIntents, onClose: () -> Unit) {
    var editing by remember { mutableStateOf<BoardFieldView?>(null) }
    var making by remember { mutableStateOf(false) }
    Sheet("Fields", onClose) {
        RunovaText("A field is one more thing a card can say, such as a priority or a number of hours.", Modifier.padding(horizontal = 4.dp), RunovaType.small, RunovaTheme.colors.mutedForeground)
        board.fields.forEach { field ->
            MenuRow(field.name, detail = field.kindLabel + if (field.onCard) ", shown on the card" else "", trailing = { RunovaIcon(RunovaIcons.Edit, size = 13.dp, color = RunovaTheme.colors.mutedForeground) }) { editing = field }
        }
        RunovaButton("New field", { making = true }, Modifier.fillMaxWidth(), ButtonKind.Soft, icon = RunovaIcons.Add)
    }
    val field = editing
    if (field != null || making) {
        FieldSheet(field, screen, intents) {
            editing = null
            making = false
        }
    }
}

@Composable
private fun FieldSheet(field: BoardFieldView?, screen: BoardsScreen, intents: BoardIntents, onClose: () -> Unit) {
    var name by remember { mutableStateOf(field?.name.orEmpty()) }
    var kind by remember { mutableStateOf(field?.kind ?: "text") }
    var onCard by remember { mutableStateOf(field?.onCard ?: true) }
    var options by remember { mutableStateOf(field?.options ?: listOf(ChoiceView("", "", null, ""))) }
    Sheet(if (field == null) "New field" else "Change the field", onClose) {
        RunovaTextField(name, { name = it }, "Priority", label = "Name of the field")
        if (field == null) {
            SmallTitle("What goes in it")
            ChoiceChips(screen.fieldKinds, kind) { kind = it }
        }
        if (kind == "select") {
            SmallTitle("Choices")
            options.forEachIndexed { at, option ->
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    RunovaTextField(
                        option.label,
                        { text -> options = options.toMutableList().also { it[at] = option.copy(label = text) } },
                        "Choice ${at + 1}",
                        Modifier.weight(1f),
                    )
                    IconButton(RunovaIcons.Close, "Remove choice ${at + 1}") { options = options.filterIndexed { index, _ -> index != at } }
                }
            }
            RunovaButton("Add a choice", { options = options + ChoiceView("", "", null, "") }, kind = ButtonKind.Ghost, icon = RunovaIcons.Add)
        }
        ToggleRow("Show it on the card", "So it can be read without opening the card.", onCard) { onCard = it }
        val ready = name.isNotBlank() && (kind != "select" || options.any { it.label.isNotBlank() })
        RunovaButton(
            "Save",
            {
                intents.act(
                    if (field == null) BoardIntent.AddField(name, kind, options.map { it.label }, onCard)
                    else BoardIntent.EditField(field.id, name, if (kind == "select") options else emptyList(), onCard),
                )
                onClose()
            },
            Modifier.fillMaxWidth(),
            enabled = ready,
        )
        if (field != null) {
            MenuRow("Delete the field", RunovaIcons.Trash, danger = true) {
                intents.act(BoardIntent.DeleteField(field.id))
                onClose()
            }
        }
    }
}

@Composable
internal fun CopySheet(board: BoardView, screen: BoardsScreen, intents: BoardIntents, onClose: () -> Unit) {
    var name by remember { mutableStateOf("${board.name} (copy)") }
    var team by remember { mutableStateOf(screen.teams.firstOrNull { it.name == board.team }?.id ?: screen.teams.firstOrNull()?.id ?: 0L) }
    var cards by remember { mutableStateOf(true) }
    Sheet("Copy the board", onClose) {
        RunovaTextField(name, { name = it }, "Name", label = "Name of the copy")
        TeamChips(screen.teams, team) { team = it }
        ToggleRow("With its cards", "Lists, labels, fields and rules always come along. Comments stay here.", cards) { cards = it }
        RunovaButton(
            "Make the copy",
            {
                intents.act(BoardIntent.CopyBoard(name, team, cards))
                onClose()
            },
            Modifier.fillMaxWidth(),
            enabled = name.isNotBlank() && screen.teams.isNotEmpty(),
            icon = RunovaIcons.Copy,
        )
    }
}

private enum class ListPart { Main, Edit, MoveCards, OtherBoard }

/** What can be done with a list. */
@Composable
internal fun ListSheet(list: BoardListView, board: BoardView, screen: BoardsScreen, intents: BoardIntents, onClose: () -> Unit) {
    var part by remember { mutableStateOf(ListPart.Main) }
    val act = { intent: BoardIntent ->
        intents.act(intent)
        onClose()
    }
    val at = board.lists.indexOfFirst { it.id == list.id }
    Sheet(list.name, onClose) {
        when (part) {
            ListPart.Main -> {
                if (board.canWrite) {
                    MenuRow("Name, color and limit", RunovaIcons.Edit) { part = ListPart.Edit }
                    if (at > 0) {
                        val before = board.lists.getOrNull(at - 2)
                        MenuRow("Move to the left", RunovaIcons.Left) { act(BoardIntent.MoveList(list.id, if (before == null) PutAt.Top else PutAt.After(before.id))) }
                    }
                    board.lists.getOrNull(at + 1)?.let { next ->
                        MenuRow("Move to the right", RunovaIcons.Right) { act(BoardIntent.MoveList(list.id, PutAt.After(next.id))) }
                    }
                    MenuRow("Move to another board", RunovaIcons.External) { part = ListPart.OtherBoard }
                    MenuRow("Copy the list", RunovaIcons.Copy) { act(BoardIntent.CopyList(list.id)) }
                    if (list.cards.isNotEmpty()) {
                        SmallTitle("Sort its cards")
                        ChoiceChips(screen.listSorts, null) { act(BoardIntent.SortList(list.id, it)) }
                        MenuRow("Move all cards", RunovaIcons.Right) { part = ListPart.MoveCards }
                        MenuRow("Archive all cards", RunovaIcons.Stash, danger = true) { act(BoardIntent.ArchiveAllCards(list.id)) }
                    }
                    MenuRow("Archive the list", RunovaIcons.Stash, danger = true) { act(BoardIntent.ArchiveList(list.id, true)) }
                } else {
                    Quiet("You can look at this board, and not change it.")
                }
            }
            ListPart.Edit -> EditList(list, screen, intents, onClose)
            ListPart.MoveCards -> {
                SmallTitle("All cards go to")
                board.lists.filter { it.id != list.id }.forEach { to -> MenuRow(to.name) { act(BoardIntent.MoveAllCards(list.id, to.id)) } }
            }
            ListPart.OtherBoard -> OtherBoards(board, screen) { act(BoardIntent.MoveListToBoard(list.id, it)) }
        }
    }
}

/** The other boards something can go to. */
@Composable
internal fun OtherBoards(board: BoardView?, screen: BoardsScreen, onPick: (Long) -> Unit) {
    val boards = screen.sections.flatMap { it.boards }.distinctBy { it.id }.filter { it.id != board?.id && !it.onlyName }
    if (boards.isEmpty()) Quiet("There is no other board yet.")
    boards.forEach { other ->
        MenuRow(other.name, detail = other.team, leading = { Box(Modifier.size(width = 30.dp, height = 22.dp).boardBackground(other.background)) }) { onPick(other.id) }
    }
}

@Composable
private fun EditList(list: BoardListView, screen: BoardsScreen, intents: BoardIntents, onClose: () -> Unit) {
    var name by remember { mutableStateOf(list.name) }
    var color by remember { mutableStateOf(list.color) }
    var limit by remember { mutableStateOf(list.wipLimit?.toString().orEmpty()) }
    RunovaTextField(name, { name = it }, "Name", label = "Name of the list")
    SmallTitle("Color")
    ColorDots(screen.colors, color, { color = it }, none = "No color")
    SmallTitle("How many cards at most")
    RunovaTextField(limit, { text -> limit = text.filter(Char::isDigit).take(3) }, "No limit", label = "How many cards at most")
    RunovaButton(
        "Save",
        {
            intents.act(BoardIntent.EditList(list.id, name, color, limit.toUIntOrNull()?.takeIf { it > 0u }))
            onClose()
        },
        Modifier.fillMaxWidth().padding(top = 6.dp),
        enabled = name.isNotBlank(),
    )
}

/** Reads the lists of another board, and shows them once they are here. */
@Composable
internal fun ListsOf(boardId: Long, screen: BoardsScreen, intents: BoardIntents, onPick: (Long) -> Unit) {
    LaunchedEffect(boardId) { intents.act(BoardIntent.LoadTarget(boardId)) }
    val target = screen.moveTarget?.takeIf { it.boardId == boardId }
    if (target == null) Quiet("Looking…")
    target?.lists?.forEach { list -> MenuRow(list.label) { onPick(list.value.toLong()) } }
}
