package com.runovahq.mail.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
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
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.RunovaChip
import com.runovahq.app.design.RunovaEmptyState
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaIsland
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import uniffi.runova_mail.SearchView

/** What the search understands besides words. Those that end in a colon wait for the rest. */
private val OPERATORS = listOf(
    "From" to "from:",
    "To" to "to:",
    "Subject" to "subject:",
    "Has files" to "has:attachment",
    "Unread" to "is:unread",
    "Starred" to "is:starred",
    "After a day" to "after:",
    "Before a day" to "before:",
)

/** Searching while somebody types: what is on the phone at once, and the rest from the server. */
@Composable
fun SearchScreen(search: SearchView, openThread: String?) {
    val core = LocalCore.current
    val focus = remember { FocusRequester() }
    val keyboard = LocalFocusManager.current
    var typed by remember { mutableStateOf(TextFieldValue(search.text, TextRange(search.text.length))) }
    val type = { next: TextFieldValue ->
        val isNew = next.text != typed.text
        typed = next
        if (isNew) core.search(next.text)
    }
    // Not when somebody comes back from a conversation they found.
    LaunchedEffect(Unit) { if (search.text.isEmpty()) focus.requestFocus() }
    // Somebody's mail was asked for from elsewhere while this is open.
    LaunchedEffect(search.text) {
        if (search.text.startsWith("from:") && typed.text.isEmpty()) typed = TextFieldValue(search.text, TextRange(search.text.length))
    }
    BackHandler { core.closeSearch() }
    Column(Modifier.fillMaxSize()) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(start = 6.dp, end = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            RoundButton(RunovaIcons.Back, "Back") { core.closeSearch() }
            SearchField(typed, type, focus) { keyboard.clearFocus() }
        }
        RunovaIsland(Modifier.weight(1f).padding(bottom = 6.dp)) {
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 10.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                for ((name, operator) in OPERATORS) {
                    if (operator in typed.text) continue
                    RunovaChip(name, {
                        val before = typed.text.trimEnd()
                        val text = (if (before.isEmpty()) operator else "$before $operator") + if (operator.endsWith(":")) "" else " "
                        type(TextFieldValue(text, TextRange(text.length)))
                        focus.requestFocus()
                    })
                }
            }
            Results(search, openThread)
        }
    }
}

@Composable
private fun SearchField(typed: TextFieldValue, onType: (TextFieldValue) -> Unit, focus: FocusRequester, onDone: () -> Unit) {
    val colors = RunovaTheme.colors
    Row(
        Modifier.fillMaxWidth().height(44.dp).clip(CircleShape).background(colors.foreground.copy(alpha = 0.05f))
            .border(1.dp, colors.foreground.copy(alpha = 0.08f), CircleShape).padding(start = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        RunovaIcon(RunovaIcons.Search, size = 14.dp, color = colors.mutedForeground)
        BasicTextField(
            typed,
            onType,
            Modifier.weight(1f).focusRequester(focus).semantics { contentDescription = "Search your mail" },
            singleLine = true,
            textStyle = RunovaType.body.copy(color = colors.foreground),
            cursorBrush = SolidColor(colors.primary),
            keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { onDone() }),
            decorationBox = { inner ->
                Box(contentAlignment = Alignment.CenterStart) {
                    if (typed.text.isEmpty()) RunovaText("Search your mail", color = colors.mutedForeground, maxLines = 1)
                    inner()
                }
            },
        )
        if (typed.text.isNotEmpty()) {
            RoundButton(RunovaIcons.Close, "Clear", isPlain = true) {
                onType(TextFieldValue())
                focus.requestFocus()
            }
        }
    }
}

@Composable
private fun Results(search: SearchView, openThread: String?) {
    val core = LocalCore.current
    val colors = RunovaTheme.colors
    val hasWords = search.text.isNotBlank()
    if (search.rows.isEmpty()) {
        when {
            !hasWords -> RunovaEmptyState(RunovaIcons.Search, "Find a message", "By a word in it, by who sent it, or by what it has.")
            search.isSearching -> RowSkeletons(5)
            else -> RunovaEmptyState(
                RunovaIcons.Search,
                "Nothing found",
                if (search.isPhoneOnly) "Your mail server could not be asked, so this is only about what is on your phone." else "Try fewer words.",
            )
        }
        return
    }
    val list = rememberLazyListState()
    LaunchedEffect(list.canScrollForward, search.rows.size) { if (!list.canScrollForward && search.hasMore) core.loadMore() }
    LazyColumn(Modifier.fillMaxSize().imePadding(), list, contentPadding = PaddingValues(bottom = 24.dp)) {
        items(search.rows, { "${it.account}/${it.thread}" }) { row ->
            MailRow(
                row,
                onOpen = { row.draft?.let { core.editDraft(row.account, it) } ?: core.openThread(row.ref()) },
                Modifier.animateItem(),
                isOpen = row.thread == openThread,
            )
        }
        item("state") {
            Row(
                Modifier.fillMaxWidth().padding(16.dp).animateItem().semantics { liveRegion = LiveRegionMode.Polite },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally),
            ) {
                if (search.isSearching) Spinner(size = 14.dp)
                val text = when {
                    search.isSearching -> "Looking on your mail server as well…"
                    search.isPhoneOnly -> "Your mail server could not be asked. This is what is on your phone."
                    else -> ""
                }
                if (text.isNotEmpty()) RunovaText(text, style = RunovaType.small, color = colors.mutedForeground)
            }
        }
    }
}
