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
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.RunovaAvatar
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import kotlinx.coroutines.delay
import uniffi.runova_mail.MailException
import uniffi.runova_mail.PersonInput
import uniffi.runova_mail.PersonView
import uniffi.runova_mail.isMailAddress
import uniffi.runova_mail.readPeople

/** Who one of the fields for people has, and what is being typed into it. */
class PeopleState(people: List<PersonView>, private val onChange: (List<PersonInput>) -> Unit) {
    var people by mutableStateOf(people)
        private set
    var typed by mutableStateOf("")
        private set

    /** A comma, a semicolon or a new line ends an address, also in what somebody pasted. */
    fun type(text: String) {
        if (text.any { it in ",;\n" }) add(text) else typed = text
        // Nobody has a space after a whole address, so that ends it too.
        if (typed.endsWith(' ') && isMailAddress(typed.trim())) commit()
    }

    private fun add(text: String) {
        typed = ""
        val new = readPeople(text).filter { one -> people.none { it.address == one.address } }
        if (new.isNotEmpty()) change(people + new)
    }

    fun add(person: PersonView) {
        typed = ""
        if (people.none { it.address == person.address }) change(people + person)
    }

    /** Takes what was typed as it is, so nobody is forgotten when Send is pressed. */
    fun commit() {
        if (typed.isNotBlank()) add(typed)
    }

    fun remove(person: PersonView) = change(people - person)

    private fun change(next: List<PersonView>) {
        people = next
        onChange(next.map { person -> PersonInput(person.name.takeIf { it != person.address }, person.address) })
    }
}

/** A field for people: those that are in it as chips, and somebody the phone knows while typing. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun PeopleField(
    title: String,
    state: PeopleState,
    modifier: Modifier = Modifier,
    focus: FocusRequester = remember { FocusRequester() },
    onNext: () -> Unit,
    trailing: (@Composable () -> Unit)? = null,
) {
    val colors = RunovaTheme.colors
    val core = LocalCore.current
    var found by remember { mutableStateOf(emptyList<PersonView>()) }
    var hasFocus by remember { mutableStateOf(false) }
    LaunchedEffect(state.typed) {
        val words = state.typed.trim()
        if (words.isEmpty()) {
            found = emptyList()
            return@LaunchedEffect
        }
        delay(80)
        found = try {
            core.suggest(words).filter { one -> state.people.none { it.address == one.address } }
        } catch (_: MailException) {
            emptyList()
        }
    }
    Column(modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(start = 16.dp), verticalAlignment = Alignment.Top) {
            RunovaText(title, Modifier.padding(top = 14.dp).width(44.dp), color = colors.mutedForeground, maxLines = 1)
            FlowRow(
                Modifier.weight(1f).padding(vertical = 8.dp).animateContentSize(tween(160)),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                for (person in state.people) Chip(person) { state.remove(person) }
                Box(Modifier.heightIn(min = 32.dp).weight(1f).widthIn(min = 120.dp), contentAlignment = Alignment.CenterStart) {
                    BasicTextField(
                        state.typed,
                        state::type,
                        Modifier.fillMaxWidth().focusRequester(focus)
                            .onFocusChanged {
                                if (hasFocus && !it.isFocused) state.commit()
                                hasFocus = it.isFocused
                            }
                            .onPreviewKeyEvent {
                                val isBack = it.key == Key.Backspace && it.type == KeyEventType.KeyDown
                                val last = state.people.lastOrNull()
                                if (!isBack || state.typed.isNotEmpty() || last == null) return@onPreviewKeyEvent false
                                state.remove(last)
                                true
                            }
                            .semantics { contentDescription = title },
                        singleLine = true,
                        textStyle = RunovaType.body.copy(color = colors.foreground),
                        cursorBrush = SolidColor(colors.primary),
                        keyboardOptions = KeyboardOptions(
                            autoCorrectEnabled = false, keyboardType = KeyboardType.Email, imeAction = ImeAction.Next,
                        ),
                        keyboardActions = KeyboardActions(
                            onNext = { if (state.typed.isBlank()) onNext() else state.commit() },
                        ),
                    )
                }
            }
            trailing?.invoke()
        }
        AnimatedVisibility(hasFocus && found.isNotEmpty(), enter = expandVertically() + fadeIn(), exit = shrinkVertically() + fadeOut()) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 10.dp).padding(bottom = 8.dp)) {
                for (person in found.take(5)) Suggestion(person) { state.add(person) }
            }
        }
    }
}

@Composable
private fun Chip(person: PersonView, onRemove: () -> Unit) {
    val colors = RunovaTheme.colors
    val isGood = remember(person.address) { isMailAddress(person.address) }
    val ink = if (isGood) colors.foreground else colors.destructive
    Row(
        Modifier.heightIn(min = 32.dp).widthIn(max = 260.dp).clip(CircleShape)
            .background(if (isGood) colors.foreground.copy(alpha = 0.08f) else colors.destructive.copy(alpha = 0.14f))
            .clickable(role = Role.Button, onClick = onRemove)
            .semantics { contentDescription = "Remove ${person.address}" }
            .padding(start = if (isGood) 4.dp else 12.dp, end = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(7.dp),
    ) {
        if (isGood) RunovaAvatar(person.initials, person.tone.toInt(), size = 24.dp)
        RunovaText(person.name, Modifier.weight(1f, fill = false), RunovaType.label, ink, maxLines = 1)
        RunovaIcon(RunovaIcons.Close, size = 10.dp, color = ink.copy(alpha = 0.6f))
    }
}

@Composable
private fun Suggestion(person: PersonView, onClick: () -> Unit) {
    val colors = RunovaTheme.colors
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(RoundedCornerShape(12.dp))
            .clickable(role = Role.Button, onClick = onClick).padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        RunovaAvatar(person.initials, person.tone.toInt(), Modifier.size(32.dp), size = 32.dp)
        Column(Modifier.weight(1f)) {
            RunovaText(person.name, style = RunovaType.label, maxLines = 1)
            if (person.name != person.address) {
                RunovaText(person.address, style = RunovaType.small, color = colors.mutedForeground, maxLines = 1)
            }
        }
    }
}
