package com.runovahq.app.ui.boards

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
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
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.BadgeTone
import com.runovahq.app.design.ButtonKind
import com.runovahq.app.design.RunovaBadge
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaCard
import com.runovahq.app.design.RunovaEmptyState
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTextArea
import com.runovahq.app.design.RunovaTextField
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaToggle
import com.runovahq.app.design.RunovaType
import com.runovahq.app.ui.LoadingRows
import uniffi.runova_ffi.BoardActivityView
import uniffi.runova_ffi.BoardIntent
import uniffi.runova_ffi.BoardPanel
import uniffi.runova_ffi.BoardView
import uniffi.runova_ffi.BoardsScreen
import uniffi.runova_ffi.ChoiceView
import uniffi.runova_ffi.HistoryView
import uniffi.runova_ffi.RuleEditorView
import uniffi.runova_ffi.RuleFieldKind
import uniffi.runova_ffi.RuleFieldView
import uniffi.runova_ffi.RulePartView
import uniffi.runova_ffi.RuleRole

/** The pages that open over a board: what happened, the archive, its rules and its link. */
@Composable
internal fun BoardPanels(board: BoardView, screen: BoardsScreen, intents: BoardIntents) {
    val close = { intents.act(BoardIntent.ShowPanel(null)) }
    when (board.panel) {
        BoardPanel.ACTIVITY -> PanelPage("Activity", close) {
            History(board.history, { intents.act(BoardIntent.MoreHistory) }) { intents.act(BoardIntent.OpenCard(it)) }
        }
        BoardPanel.ARCHIVE -> PanelPage("Archive", close) { Archive(board, screen.pictures, intents) }
        BoardPanel.SHARE -> PanelPage("Share with a link", close) { Share(board, screen, intents) }
        BoardPanel.RULES -> {
            val editor = board.rules.editor
            if (editor != null) {
                PanelPage(if (editor.id == null) "New rule" else "Change the rule", { intents.act(BoardIntent.CancelRule) }) { RuleEditor(editor, intents) }
            } else {
                PanelPage("Automation", close) { Rules(board, intents) }
            }
        }
        null -> {}
    }
}

@Composable
internal fun HistoryRow(entry: BoardActivityView, onClick: (() -> Unit)? = null) {
    val colors = RunovaTheme.colors
    Row(
        Modifier
            .fillMaxWidth()
            .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier)
            .padding(horizontal = 4.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(11.dp),
    ) {
        PersonDot(entry.actor, 28.dp)
        Column(Modifier.weight(1f)) {
            RunovaText("${entry.actor.name} ${entry.text}", style = RunovaType.small)
            RunovaText(entry.`when`, style = RunovaType.caption, color = colors.mutedForeground)
        }
    }
}

@Composable
private fun History(history: HistoryView, onMore: () -> Unit, onCard: (Long) -> Unit) {
    if (history.entries.isEmpty()) {
        if (history.loading) LoadingRows() else Quiet("Nothing has happened here yet.", Modifier.padding(16.dp))
        return
    }
    LazyColumn(contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp)) {
        items(history.entries, key = { it.id }) { entry ->
            val card = entry.cardId
            HistoryRow(entry, if (card != null) ({ onCard(card) }) else null)
        }
        if (history.more) {
            item(key = "more") { RunovaButton(if (history.loading) "Reading…" else "Show more", onMore, kind = ButtonKind.Soft, enabled = !history.loading) }
        }
    }
}

@Composable
private fun Archive(board: BoardView, pictures: List<String>, intents: BoardIntents) {
    val archive = board.archive
    if (archive.loading && archive.cards.isEmpty() && archive.lists.isEmpty()) return LoadingRows()
    if (archive.cards.isEmpty() && archive.lists.isEmpty()) {
        return RunovaEmptyState(RunovaIcons.Stash, "The archive is empty", "Cards and lists you archive are kept here until you delete them.")
    }
    LazyColumn(contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (archive.lists.isNotEmpty()) item(key = "lists") { SmallTitle("Lists") }
        items(archive.lists, key = { "l-" + it.value }) { list ->
            val id = list.value.toLong()
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                RunovaText(list.label, Modifier.weight(1f), RunovaType.label, maxLines = 1)
                if (board.canWrite) {
                    IconButton(RunovaIcons.Undo, "Bring back ${list.label}") { intents.act(BoardIntent.ArchiveList(id, false)) }
                    IconButton(RunovaIcons.Trash, "Delete ${list.label}", ink = RunovaTheme.colors.severityCritical) { intents.act(BoardIntent.DeleteList(id)) }
                }
            }
        }
        if (archive.cards.isNotEmpty()) item(key = "cards") { SmallTitle("Cards") }
        items(archive.cards, key = { it.id }) { card ->
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.weight(1f)) { CardTile(card, pictures, Modifier.clickable(role = Role.Button) { intents.act(BoardIntent.OpenCard(card.id)) }) }
                if (board.canWrite) {
                    IconButton(RunovaIcons.Undo, "Bring back ${card.title}") { intents.act(BoardIntent.ArchiveCard(card.id, false)) }
                    IconButton(RunovaIcons.Trash, "Delete ${card.title}", ink = RunovaTheme.colors.severityCritical) { intents.act(BoardIntent.DeleteCard(card.id)) }
                }
            }
        }
    }
}

@Composable
private fun Share(board: BoardView, screen: BoardsScreen, intents: BoardIntents) {
    val colors = RunovaTheme.colors
    val share = board.share
    Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        RunovaText(
            "Anyone with the link can read this board without an account. They see lists, cards and pictures, and no people, comments or files. Search engines are told to leave it alone.",
            style = RunovaType.body,
            color = colors.mutedForeground,
        )
        RunovaCard(Modifier.fillMaxWidth(), PaddingValues(6.dp)) {
            ToggleRow("The link works", share.detail.ifEmpty { null }, share.on, enabled = !screen.busy) { intents.act(BoardIntent.ShareBoard(it)) }
        }
        val url = share.url
        when {
            url != null -> {
                RunovaText(url, style = RunovaType.small, color = colors.primary)
                RunovaButton("Send the link", { intents.shareLink(url) }, Modifier.fillMaxWidth(), icon = RunovaIcons.Share)
            }
            share.loading -> Quiet("Looking…")
            share.on -> Quiet("The address is only shown when the link is made. Turn it off and on for a new one.")
        }
    }
}

// ---- Rules

@Composable
private fun Rules(board: BoardView, intents: BoardIntents) {
    val colors = RunovaTheme.colors
    val rules = board.rules
    LazyColumn(contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item(key = "about") {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                RunovaText("A rule does a step for you: when something happens, if the card is of a kind, then do this.", style = RunovaType.small, color = colors.mutedForeground)
                if (board.canManage) RunovaButton("New rule", { intents.act(BoardIntent.StartRule(null)) }, icon = RunovaIcons.Add)
            }
        }
        if (rules.loading && rules.rules.isEmpty()) item(key = "loading") { LoadingRows() }
        items(rules.rules, key = { "r-${it.id}" }) { rule ->
            RunovaCard(Modifier.fillMaxWidth(), PaddingValues(12.dp)) {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        RunovaText(rule.name, Modifier.weight(1f), RunovaType.labelStrong, maxLines = 2)
                        if (rule.broken) RunovaBadge("Needs a fix", BadgeTone.Warning)
                        RunovaToggle(rule.enabled, { intents.act(BoardIntent.EnableRule(rule.id, it)) }, "${rule.name} is on", enabled = board.canManage)
                    }
                    RunovaText(rule.sentence, style = RunovaType.small)
                    RunovaText(rule.detail, style = RunovaType.small, color = if (rule.broken) colors.warning else colors.mutedForeground)
                    Row {
                        val open = rules.runsOf == rule.id
                        RunovaButton(if (open) "Hide the log" else "Log", { intents.act(BoardIntent.ShowRuns(if (open) null else rule.id)) }, kind = ButtonKind.Ghost)
                        if (board.canManage) {
                            RunovaButton("Change", { intents.act(BoardIntent.EditRule(rule.id)) }, kind = ButtonKind.Ghost)
                            IconButton(RunovaIcons.Trash, "Delete ${rule.name}", ink = colors.severityCritical) { intents.act(BoardIntent.DeleteRule(rule.id)) }
                        }
                    }
                    if (rules.runsOf == rule.id) {
                        if (rules.runs.isEmpty()) Quiet("It has not run in the last 30 days.")
                        rules.runs.forEach { run ->
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                RunovaText(run.text, Modifier.weight(1f), RunovaType.small, if (run.failed) colors.severityCritical else colors.foreground)
                                RunovaText(run.`when`, style = RunovaType.small, color = colors.mutedForeground)
                            }
                        }
                    }
                }
            }
        }
        if (rules.ready.isNotEmpty()) item(key = "ready") { SmallTitle("Ready to use") }
        itemsIndexed(rules.ready, key = { at, _ -> "ready-$at" }) { at, ready ->
            MenuRow(ready.name, RunovaIcons.Bolt, ready.sentence) { intents.act(BoardIntent.StartRule(at.toUInt())) }
        }
    }
}

@Composable
private fun RuleEditor(editor: RuleEditorView, intents: BoardIntents) {
    val colors = RunovaTheme.colors
    var name by remember { mutableStateOf(editor.name) }
    Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        RunovaTextField(
            name,
            {
                name = it
                intents.act(BoardIntent.NameRule(it))
            },
            "What it is for",
            label = "Name of the rule",
        )
        RunovaText(editor.sentence, Modifier.clip(androidx.compose.foundation.shape.RoundedCornerShape(12.dp)).background(colors.primary.copy(alpha = 0.1f)).fillMaxWidth().padding(12.dp), RunovaType.small)
        Step("When")
        Part(editor.trigger, editor.triggers, intents)
        Step("If")
        if (editor.conditions.isEmpty()) Quiet("Every card. Add a condition to pick some.")
        editor.conditions.forEach { Part(it, editor.conditionKinds, intents) }
        RunovaButton("Add a condition", { intents.act(BoardIntent.AddRulePart(RuleRole.CONDITION)) }, kind = ButtonKind.Soft, icon = RunovaIcons.Add)
        Step("Then")
        editor.actions.forEach { Part(it, editor.actionKinds, intents, removable = editor.actions.size > 1) }
        RunovaButton("Add an action", { intents.act(BoardIntent.AddRulePart(RuleRole.ACTION)) }, kind = ButtonKind.Soft, icon = RunovaIcons.Add)
        editor.problem?.let { RunovaText(it, style = RunovaType.small, color = colors.severityCritical) }
        RunovaButton(if (editor.saving) "Saving…" else "Save the rule", { intents.act(BoardIntent.SaveRule) }, Modifier.fillMaxWidth(), enabled = !editor.saving)
    }
}

@Composable
private fun Step(name: String) {
    RunovaText(name, Modifier.padding(top = 6.dp), RunovaType.title, RunovaTheme.colors.primary)
}

@Composable
private fun Part(part: RulePartView, kinds: List<ChoiceView>, intents: BoardIntents, removable: Boolean = part.role != RuleRole.TRIGGER) {
    val colors = RunovaTheme.colors
    RunovaCard(Modifier.fillMaxWidth(), PaddingValues(12.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Picker("", part.label, kinds, part.kind, Modifier.weight(1f)) { intents.act(BoardIntent.PickRuleKind(part.role, part.index, it)) }
                if (removable) IconButton(RunovaIcons.Close, "Remove: ${part.label}", ink = colors.mutedForeground) { intents.act(BoardIntent.RemoveRulePart(part.role, part.index)) }
            }
            part.not?.let { not ->
                ChoiceChips(listOf(ChoiceView("is", "Is so", null, ""), ChoiceView("not", "Is not so", null, "")), if (not) "not" else "is") {
                    intents.act(BoardIntent.TurnCondition(part.index, it == "not"))
                }
            }
            part.fields.forEach { field ->
                RuleField(part, field) { intents.act(BoardIntent.SetRuleField(part.role, part.index, field.key, it)) }
            }
            part.problem?.let { RunovaText(it, style = RunovaType.small, color = colors.severityCritical) }
        }
    }
}

@Composable
private fun RuleField(part: RulePartView, field: RuleFieldView, onChange: (String) -> Unit) {
    if (field.kind == RuleFieldKind.CHOICE) {
        val shown = field.options.firstOrNull { it.value == field.value }?.label ?: "Pick one"
        Picker(field.label, shown, field.options, field.value, Modifier.fillMaxWidth(), onChange)
        return
    }
    // Typed here and sent along, so a letter is never lost to an answer that is behind.
    var text by remember(part.kind, field.key) { mutableStateOf(field.value) }
    val type = { typed: String ->
        text = typed
        onChange(typed)
    }
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        RunovaText(field.label, style = RunovaType.small, color = RunovaTheme.colors.mutedForeground)
        when (field.kind) {
            RuleFieldKind.LONG_TEXT -> {
                RunovaTextArea(text, type, field.label, minHeight = 60.dp)
                Quiet("{card}, {list}, {board}, {person} and {date} are filled in when it runs.")
            }
            RuleFieldKind.LINES -> RunovaTextArea(text, type, field.label, minHeight = 80.dp)
            RuleFieldKind.NUMBER -> RunovaTextField(text, { typed -> type(typed.filter { it.isDigit() || it == '-' || it == '.' }) }, "0", label = field.label)
            RuleFieldKind.TIME -> TimePicker(field.value, onChange)
            else -> RunovaTextField(text, type, field.label, label = field.label)
        }
    }
}

/** A value that opens its choices in a sheet. */
@Composable
internal fun Picker(label: String, shown: String, options: List<ChoiceView>, value: String, modifier: Modifier = Modifier, onPick: (String) -> Unit) {
    val colors = RunovaTheme.colors
    var open by remember { mutableStateOf(false) }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        if (label.isNotEmpty()) RunovaText(label, style = RunovaType.small, color = colors.mutedForeground)
        Row(
            Modifier
                .fillMaxWidth()
                .clip(CircleShape)
                .background(colors.foreground.copy(alpha = 0.06f))
                .clickable(role = Role.DropdownList) { open = true }
                .semantics(mergeDescendants = true) { if (label.isNotEmpty()) contentDescription = label }
                .heightIn(min = 44.dp)
                .padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            RunovaText(shown, Modifier.weight(1f), RunovaType.body, maxLines = 1)
            RunovaIcon(RunovaIcons.Down, size = 11.dp, color = colors.mutedForeground)
        }
    }
    if (open) {
        androidx.compose.ui.window.Dialog({ open = false }, androidx.compose.ui.window.DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
            Sheet(label.ifEmpty { "Pick one" }, { open = false }) {
                var group = ""
                options.forEach { option ->
                    if (option.group != group) {
                        group = option.group
                        SmallTitle(group)
                    }
                    MenuRow(
                        option.label,
                        picked = option.value == value,
                        leading = option.color?.let { color -> { Box(Modifier.clip(CircleShape).background(paintOf(color).solid).padding(7.dp)) } },
                    ) {
                        onPick(option.value)
                        open = false
                    }
                }
            }
        }
    }
}

/** Asks the core for something once, when this comes on show. */
@Composable
internal fun OnShow(key: Any?, act: () -> Unit) {
    LaunchedEffect(key) { act() }
}
