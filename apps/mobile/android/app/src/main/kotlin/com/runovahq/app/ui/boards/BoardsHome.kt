package com.runovahq.app.ui.boards

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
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
import com.runovahq.app.design.RunovaScreen
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTextField
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaToggle
import com.runovahq.app.design.RunovaType
import com.runovahq.app.ui.LoadingRows
import uniffi.runova_ffi.AppView
import uniffi.runova_ffi.BoardIntent
import uniffi.runova_ffi.BoardTeamView
import uniffi.runova_ffi.BoardTileView
import uniffi.runova_ffi.BoardsPlace
import uniffi.runova_ffi.BoardsScreen
import uniffi.runova_ffi.CardRowView
import uniffi.runova_ffi.ChoiceView

/**
 * A board or a card, which take the whole screen over the tabs. True when it drew something. The
 * cards a notice, My work or a search leads to are opened over whatever was on show.
 */
@Composable
fun BoardsOverlay(view: AppView, intents: BoardIntents): Boolean {
    val screen = view.boards
    val open = screen.board != null || screen.boardLoading || screen.boardProblem != null
    if (!open && screen.card == null) return false
    CompositionLocalProvider(LocalBoardPicture provides intents.picture) {
        Box(Modifier.fillMaxSize()) {
            if (open) BoardScreen(screen, intents)
            screen.card?.let { CardScreen(it, screen, intents) }
            view.error?.let {
                ProblemBar(it, Modifier.align(Alignment.BottomCenter).padding(16.dp))
            }
        }
    }
    return true
}

private val Places = listOf(
    Triple(BoardsPlace.HOME, "Boards", RunovaIcons.Boards),
    Triple(BoardsPlace.WORK, "My work", RunovaIcons.Success),
    Triple(BoardsPlace.SEARCH, "Search", RunovaIcons.Search),
)

/** The boards of every team, what is yours on them, and a search through all cards. */
@Composable
fun BoardsTab(view: AppView, intents: BoardIntents, withTitle: Boolean = true) {
    val screen = view.boards
    var creating by remember { mutableStateOf(false) }
    var more by remember { mutableStateOf(false) }
    CompositionLocalProvider(LocalBoardPicture provides intents.picture) {
        Box(Modifier.fillMaxSize()) {
            val actions: @Composable () -> Unit = {
                Row {
                    IconButton(RunovaIcons.More, "More about boards") { more = true }
                    if (screen.teams.isNotEmpty()) IconButton(RunovaIcons.Add, "New board") { creating = true }
                }
            }
            if (withTitle) {
                RunovaScreen("Boards", trailing = actions) { HomeBody(view, screen, intents, null) { creating = true } }
            } else {
                Column(Modifier.fillMaxSize()) { HomeBody(view, screen, intents, actions) { creating = true } }
            }
            if (creating) NewBoardSheet(screen, intents) { creating = false }
            if (more) MoreSheet(screen, intents) { more = false }
            screen.importNotes?.let { notes ->
                Sheet("Your board is here", { intents.act(BoardIntent.DismissImportNotes) }) {
                    notes.forEach { RunovaText(it, style = RunovaType.body) }
                    RunovaButton("Good", { intents.act(BoardIntent.DismissImportNotes) }, Modifier.fillMaxWidth())
                }
            }
        }
    }
}

@Composable
private fun HomeBody(view: AppView, screen: BoardsScreen, intents: BoardIntents, actions: (@Composable () -> Unit)?, onCreate: () -> Unit) {
    Column(Modifier.fillMaxSize()) {
        Row(
            Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp, top = 12.dp, bottom = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(Modifier.weight(1f).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Places.forEach { (place, title, icon) ->
                    val on = screen.place == place
                    RunovaChip(
                        title,
                        { intents.act(BoardIntent.Open(place)) },
                        Modifier.semantics { selected = on },
                        icon = icon,
                        tone = if (on) ChipTone.Primary else ChipTone.Soft,
                    )
                }
            }
            actions?.invoke()
        }
        Box(Modifier.weight(1f)) {
            when (screen.place) {
                BoardsPlace.HOME -> Home(screen, intents, onCreate)
                BoardsPlace.WORK -> Work(screen, intents)
                BoardsPlace.SEARCH -> CardSearch(screen, intents)
            }
            view.error?.let { ProblemBar(it, Modifier.align(Alignment.BottomCenter).padding(16.dp)) }
        }
    }
}

@Composable
private fun Home(screen: BoardsScreen, intents: BoardIntents, onCreate: () -> Unit) {
    val problem = screen.problem
    when {
        screen.loading -> LoadingRows()
        problem != null -> Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            RunovaEmptyState(RunovaIcons.Warning, "The boards could not be read", problem)
            RunovaButton("Try again", { intents.act(BoardIntent.Reload) }, icon = RunovaIcons.Refresh)
        }
        screen.sections.isEmpty() -> Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            if (screen.hasTeams) {
                RunovaEmptyState(
                    RunovaIcons.Boards,
                    "Plan work with your team",
                    "A board holds lists of cards with dates, checklists, files and comments, live for everyone on the team.",
                )
                if (screen.teams.isNotEmpty()) RunovaButton("Make the first board", onCreate, icon = RunovaIcons.Add)
            } else {
                RunovaEmptyState(
                    RunovaIcons.Team,
                    "Boards belong to a team",
                    "Make a team on runovahq.com or in the desktop app, even one with only you in it, and its boards show up here.",
                )
            }
        }
        else -> LazyColumn(
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            screen.sections.forEach { section ->
                item(key = "title-${section.title}") {
                    RunovaText(section.title, Modifier.padding(top = 6.dp).semantics { heading() }, RunovaType.labelStrong)
                }
                items(section.boards.chunked(2), key = { row -> "${section.title}-${row.first().id}" }) { row ->
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        row.forEach { BoardTile(it, screen.pictures, intents, Modifier.weight(1f)) }
                        if (row.size == 1) Box(Modifier.weight(1f))
                    }
                }
            }
        }
    }
}

@Composable
private fun BoardTile(board: BoardTileView, pictures: List<String>, intents: BoardIntents, modifier: Modifier) {
    val open = {
        intents.act(if (board.onlyName) BoardIntent.ClaimBoard(board.id) else BoardIntent.OpenBoard(board.id))
    }
    BoardBackdrop(
        board.background,
        board.picture,
        pictures,
        modifier.height(104.dp).clip(RoundedCornerShape(14.dp)).clickable(role = Role.Button, onClickLabel = if (board.onlyName) "Take over" else "Open", onClick = open),
    ) {
        Column(Modifier.fillMaxSize().padding(start = 12.dp, top = 11.dp, bottom = 10.dp, end = 4.dp)) {
            RunovaText(board.name, Modifier.weight(1f).padding(end = 8.dp), RunovaType.title, Color.White, maxLines = 2)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                if (board.private) RunovaIcon(RunovaIcons.Lock, size = 10.dp, color = Color.White.copy(alpha = 0.8f), label = "Private")
                RunovaText(
                    if (board.onlyName) "Take over" else board.detail,
                    Modifier.weight(1f),
                    RunovaType.small,
                    Color.White.copy(alpha = 0.82f),
                    maxLines = 1,
                )
            }
        }
        if (!board.onlyName) {
            IconButton(
                RunovaIcons.Star,
                if (board.starred) "Take the star off ${board.name}" else "Star ${board.name}",
                Modifier.align(Alignment.BottomEnd),
                ink = if (board.starred) paintOf("yellow").solid else Color.White.copy(alpha = 0.45f),
            ) { intents.act(BoardIntent.StarBoard(board.id, !board.starred)) }
        }
    }
}

/** One card or checklist item in a list of them, from any board. */
@Composable
internal fun CardRow(row: CardRowView, intents: BoardIntents, onOpen: () -> Unit, canFinish: Boolean = true) {
    val colors = RunovaTheme.colors
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .clickable(role = Role.Button, onClick = onOpen)
            .padding(end = 10.dp, top = 4.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (canFinish) {
            DoneCircle(row.done, "Done: ${row.title}") { done ->
                val item = row.itemId
                intents.act(if (item != null) BoardIntent.TickItem(item, done) else BoardIntent.CompleteCard(row.cardId, done))
            }
        } else {
            Box(Modifier.size(12.dp))
        }
        Column(Modifier.weight(1f).padding(vertical = 4.dp)) {
            RunovaText(
                row.title,
                style = RunovaType.label.copy(textDecoration = if (row.done) TextDecoration.LineThrough else null),
                color = if (row.done) colors.mutedForeground else colors.foreground,
                maxLines = 2,
            )
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Box(Modifier.size(8.dp).clip(CircleShape).boardBackground(row.background))
                RunovaText(row.detail, style = RunovaType.small, color = colors.mutedForeground, maxLines = 1)
            }
        }
        row.due?.let { DuePill(it, Modifier.padding(start = 8.dp)) }
    }
}

@Composable
private fun Work(screen: BoardsScreen, intents: BoardIntents) {
    val colors = RunovaTheme.colors
    val groups = screen.work
    when {
        groups == null -> LoadingRows()
        groups.isEmpty() -> RunovaEmptyState(
            RunovaIcons.Success,
            "Nothing is waiting for you",
            "Cards you are on and checklist items with your name show up here, from every board.",
        )
        else -> LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            items(groups, key = { it.label }) { group ->
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        RunovaText(
                            group.label,
                            Modifier.semantics { heading() },
                            RunovaType.labelStrong,
                            if (group.late) colors.severityCritical else colors.foreground,
                        )
                        RunovaText(group.rows.size.toString(), style = RunovaType.label, color = colors.mutedForeground)
                    }
                    RunovaCard(Modifier.fillMaxWidth(), PaddingValues(4.dp)) {
                        Column {
                            group.rows.forEach { row ->
                                CardRow(row, intents, { intents.act(BoardIntent.OpenCard(row.cardId)) })
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun CardSearch(screen: BoardsScreen, intents: BoardIntents) {
    val search = screen.search
    // The field has its own text, so typing never waits for the core. A hint puts words in it.
    var text by remember { mutableStateOf(search.query) }
    LaunchedEffect(search.query) { if (search.query.trim() != text.trim()) text = search.query }
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item(key = "field") {
            RunovaTextField(
                text,
                {
                    text = it
                    intents.act(BoardIntent.Search(it))
                },
                "Words, or label:design",
                icon = RunovaIcons.Search,
                label = "Search cards",
            )
        }
        item(key = "hints") {
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                search.hints.forEach { hint ->
                    RunovaChip(
                        hint.label,
                        { intents.act(BoardIntent.SearchHint(hint.insert)) },
                        Modifier.semantics { selected = hint.on },
                        tone = if (hint.on) ChipTone.Primary else ChipTone.Soft,
                    )
                }
            }
        }
        val total = search.totalLabel
        if (total == null) {
            item(key = "empty") { Quiet(if (search.busy) "Searching…" else "Finds cards on every board you can open, in their titles, descriptions, checklists and comments.") }
        } else {
            item(key = "total") { RunovaText(total, style = RunovaType.small, color = RunovaTheme.colors.mutedForeground) }
            if (search.rows.isNotEmpty()) {
                item(key = "rows") {
                    RunovaCard(Modifier.fillMaxWidth(), PaddingValues(4.dp)) {
                        Column {
                            search.rows.forEach { row ->
                                CardRow(row, intents, { intents.act(BoardIntent.OpenCard(row.cardId)) }, canFinish = false)
                            }
                        }
                    }
                }
            }
            if (search.more) {
                item(key = "more") { RunovaButton("Show more", { intents.act(BoardIntent.SearchMore) }, kind = ButtonKind.Soft, enabled = !search.busy) }
            }
        }
    }
}

@Composable
internal fun TeamChips(teams: List<BoardTeamView>, picked: Long, onPick: (Long) -> Unit) {
    if (teams.size < 2) return
    SmallTitle("Team")
    ChoiceChips(teams.map { ChoiceView(it.id.toString(), it.name, null, "") }, picked.toString()) { onPick(it.toLong()) }
}

@Composable
internal fun PrivateRow(private: Boolean, onChange: (Boolean) -> Unit) {
    val colors = RunovaTheme.colors
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Column(Modifier.weight(1f)) {
            RunovaText("Private", style = RunovaType.labelStrong)
            RunovaText(
                if (private) "Only people you add can open it." else "Everyone in the team can open it.",
                style = RunovaType.small,
                color = colors.mutedForeground,
            )
        }
        RunovaToggle(private, onChange, "Private")
    }
}

@Composable
private fun NewBoardSheet(screen: BoardsScreen, intents: BoardIntents, onClose: () -> Unit) {
    val colors = RunovaTheme.colors
    var name by remember { mutableStateOf("") }
    var team by remember { mutableStateOf(screen.teams.first().id) }
    var private by remember { mutableStateOf(false) }
    var background by remember { mutableStateOf("runova") }
    var template by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) { intents.act(BoardIntent.LoadTemplates) }
    Sheet("New board", onClose) {
        RunovaTextField(name, { name = it }, "Website launch", label = "Name of the board")
        TeamChips(screen.teams, team) { team = it }
        PrivateRow(private) { private = it }
        SmallTitle("Background")
        BackgroundTiles(screen.backgrounds, background) { background = it }
        SmallTitle("Start from")
        MenuRow("Blank board", detail = "To do, Doing and Done, ready to change.", picked = template == null) { template = null }
        screen.templates.forEach { each ->
            MenuRow(
                each.name,
                detail = each.about,
                picked = template == each.key,
                leading = { Box(Modifier.size(width = 34.dp, height = 24.dp).clip(RoundedCornerShape(6.dp)).boardBackground(each.background)) },
            ) {
                template = each.key
                background = each.background
                if (name.isBlank()) name = each.name
            }
        }
        RunovaButton(
            "Create board",
            {
                intents.act(BoardIntent.CreateBoard(team, name, private, background, template))
                onClose()
            },
            Modifier.fillMaxWidth().padding(top = 6.dp),
            enabled = name.isNotBlank(),
            icon = RunovaIcons.Add,
        )
        RunovaText("Free on every plan.", style = RunovaType.small.copy(fontWeight = FontWeight.Normal), color = colors.mutedForeground)
    }
}

private val EmailChoices = listOf(
    ChoiceView("off", "Off", null, ""),
    ChoiceView("hourly", "Every hour", null, ""),
    ChoiceView("instant", "Right away", null, ""),
)

/** Closed boards, bringing one in from a file, and emails. */
@Composable
private fun MoreSheet(screen: BoardsScreen, intents: BoardIntents, onClose: () -> Unit) {
    var team by remember { mutableStateOf(screen.teams.firstOrNull()?.id ?: 0L) }
    var private by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        intents.act(BoardIntent.LoadClosed)
        intents.act(BoardIntent.LoadEmails)
    }
    Sheet("Boards", onClose) {
        if (screen.teams.isNotEmpty()) {
            SmallTitle("Bring one in")
            RunovaText(
                "Export a board in Trello or Runova as JSON, and pick that file here.",
                style = RunovaType.small,
                color = RunovaTheme.colors.mutedForeground,
            )
            TeamChips(screen.teams, team) { team = it }
            PrivateRow(private) { private = it }
            RunovaButton(
                if (screen.busy) "Reading the board…" else "Pick a file",
                {
                    intents.import(team, private)
                    onClose()
                },
                Modifier.fillMaxWidth(),
                kind = ButtonKind.Soft,
                enabled = !screen.busy,
                icon = RunovaIcons.Download,
            )
        }
        screen.emails?.let { emails ->
            SmallTitle("Emails about boards")
            ChoiceChips(EmailChoices, emails) { intents.act(BoardIntent.SetEmails(it)) }
        }
        SmallTitle("Closed boards")
        val closed = screen.closed
        when {
            closed == null -> Quiet("Looking…")
            closed.isEmpty() -> Quiet("None.")
            else -> closed.forEach { board ->
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Box(Modifier.size(width = 34.dp, height = 24.dp).clip(RoundedCornerShape(6.dp)).boardBackground(board.background))
                    Column(Modifier.weight(1f)) {
                        RunovaText(board.name, style = RunovaType.label, maxLines = 1)
                        RunovaText(board.team, style = RunovaType.small, color = RunovaTheme.colors.mutedForeground, maxLines = 1)
                    }
                    if (board.canManage) {
                        IconButton(RunovaIcons.Trash, "Delete ${board.name}", ink = RunovaTheme.colors.severityCritical) {
                            intents.act(BoardIntent.DeleteBoard(board.id))
                        }
                        RunovaChip("Open again", {
                            intents.act(BoardIntent.ReopenBoard(board.id))
                            onClose()
                        }, Modifier.semantics { contentDescription = "Open ${board.name} again" })
                    }
                }
            }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(Color.Transparent))
    }
}
