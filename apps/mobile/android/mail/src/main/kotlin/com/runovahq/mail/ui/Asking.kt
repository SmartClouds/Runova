package com.runovahq.mail.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.ButtonKind
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTextField
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import uniffi.runova_mail.MailException

/** Something asked of the server that a screen waits for, and what it said when it refused. */
class Asking(private val scope: CoroutineScope) {
    var isBusy by mutableStateOf(false)
        private set
    var problem by mutableStateOf<String?>(null)
        private set

    /** The server's name for what is wrong, such as `step-up-required`. */
    var slug by mutableStateOf("")
        private set
    private var again: (() -> Unit)? = null

    /** It wants the password once more, which [ProofForm] asks for. */
    val needsProof get() = slug == "step-up-required"

    fun forget() {
        problem = null
        slug = ""
    }

    /** One thing at a time: a second tap while it runs does nothing. */
    fun ask(run: suspend () -> Unit) {
        if (isBusy) return
        isBusy = true
        again = { ask(run) }
        scope.launch {
            try {
                run()
                forget()
            } catch (error: CancellationException) {
                throw error
            } catch (error: MailException.Refused) {
                slug = error.slug
                // A field's own words say more than that something is wrong.
                problem = if (needsProof) null else error.fields.values.firstOrNull() ?: error.text
            } finally {
                isBusy = false
            }
        }
    }

    fun retry() {
        again?.invoke()
    }
}

@Composable
fun rememberAsking(): Asking {
    val scope = rememberCoroutineScope()
    return remember { Asking(scope) }
}

/** What went wrong, read out by a screen reader as well. */
@Composable
fun Problem(text: String?, modifier: Modifier = Modifier) {
    var said by remember { mutableStateOf("") }
    if (text != null) said = text
    AnimatedVisibility(text != null, modifier, enter = fadeIn() + expandVertically(), exit = fadeOut() + shrinkVertically()) {
        Row(
            Modifier.fillMaxWidth().padding(vertical = 6.dp).semantics { liveRegion = LiveRegionMode.Polite },
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            val ink = RunovaTheme.colors.destructive
            RunovaIcon(RunovaIcons.Warning, Modifier.padding(top = 2.dp), size = 13.dp, color = ink)
            RunovaText(said, style = RunovaType.label, color = ink)
        }
    }
}

@Composable
fun FormButtons(action: String, asking: Asking, isReady: Boolean, onCancel: () -> Unit, onSave: () -> Unit) {
    Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        RunovaButton("Cancel", onCancel, Modifier.weight(1f), kind = ButtonKind.Soft)
        RunovaButton(
            if (asking.isBusy) "Saving…" else action,
            onSave,
            Modifier.weight(1f),
            enabled = isReady && !asking.isBusy,
        )
    }
}

/** A folder to make, or to call something else. [id] is null for a new one. */
class FolderWish(val account: String, val id: String? = null, val name: String = "", val parent: String? = null)

@Composable
fun FolderForm(wish: FolderWish?, onDismiss: () -> Unit) {
    val core = LocalCore.current
    MailForm(wish, { if (it.id == null) "New folder" else "Rename the folder" }, onDismiss) { shown ->
        var name by remember(shown) { mutableStateOf(shown.name) }
        val asking = rememberAsking()
        val focus = remember { FocusRequester() }
        LaunchedEffect(Unit) { focus.requestFocus() }
        val save = {
            if (name.isNotBlank()) asking.ask {
                val id = shown.id
                if (id == null) core.addFolder(shown.account, name, shown.parent) else core.renameFolder(shown.account, id, name)
                onDismiss()
            }
        }
        RunovaTextField(name, { name = it }, "Trips", label = "Folder name", focus = focus, onDone = save)
        Problem(asking.problem)
        FormButtons(if (shown.id == null) "Make it" else "Save", asking, name.isNotBlank(), onDismiss, save)
    }
}

class LabelWish(val account: String, val id: String = "", val name: String = "", val color: String = "blue")

@Composable
fun LabelForm(wish: LabelWish?, onDismiss: () -> Unit) {
    val core = LocalCore.current
    MailForm(wish, { if (it.id.isEmpty()) "New label" else "Change the label" }, onDismiss) { shown ->
        var name by remember(shown) { mutableStateOf(shown.name) }
        var color by remember(shown) { mutableStateOf(shown.color) }
        val asking = rememberAsking()
        val focus = remember { FocusRequester() }
        LaunchedEffect(Unit) { focus.requestFocus() }
        val save = {
            if (name.isNotBlank()) asking.ask {
                core.saveLabel(shown.account, shown.id, name, color)
                onDismiss()
            }
        }
        RunovaTextField(name, { name = it }, "Invoices", label = "Label name", focus = focus, onDone = save)
        ColorPicker(color) { color = it }
        Problem(asking.problem)
        FormButtons(if (shown.id.isEmpty()) "Make it" else "Save", asking, name.isNotBlank(), onDismiss, save)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ColorPicker(chosen: String, onChoose: (String) -> Unit) {
    Column(Modifier.padding(top = 6.dp)) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(2.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            for (name in LABEL_COLOR_NAMES) {
                val isChosen = name == chosen
                Box(
                    Modifier.size(44.dp).clip(CircleShape)
                        .clickable(role = Role.RadioButton) { onChoose(name) }
                        .semantics {
                            contentDescription = name
                            selected = isChosen
                        },
                    contentAlignment = Alignment.Center,
                ) {
                    val ring = if (isChosen) Modifier.border(2.dp, labelColor(name), CircleShape) else Modifier
                    Box(Modifier.size(32.dp).then(ring), contentAlignment = Alignment.Center) {
                        Box(Modifier.size(22.dp).clip(CircleShape).background(labelColor(name)))
                    }
                }
            }
        }
    }
}
