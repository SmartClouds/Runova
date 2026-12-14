package com.runovahq.mail.ui

import android.util.TypedValue
import android.view.ViewGroup
import android.view.inputmethod.InputMethodManager
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.res.ResourcesCompat
import com.runovahq.app.design.ButtonKind
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaTextField
import com.runovahq.app.design.RunovaTheme
import uniffi.runova_mail.LineKind
import uniffi.runova_mail.RichText

/** Joins an editor and the buttons that belong to it. */
class EditorHandle {
    var state by mutableStateOf(EditorState())
        internal set
    internal var field: RichEdit? = null

    fun toggle(mark: Mark) = field?.toggle(mark)

    fun toggle(kind: LineKind) = field?.toggle(kind)

    fun link(address: String) = field?.link(address)

    /** Puts the cursor in the text and brings the keyboard. */
    fun focus() {
        val field = field ?: return
        field.requestFocus()
        field.context.getSystemService(InputMethodManager::class.java)?.showSoftInput(field, 0)
    }
}

/** Text with marks. What it starts with is only put in again when [revision] changes. */
@Composable
fun RichEditor(
    text: RichText,
    revision: UInt,
    handle: EditorHandle,
    hint: String,
    modifier: Modifier = Modifier,
    onText: (RichText) -> Unit,
) {
    val colors = RunovaTheme.colors
    val density = LocalDensity.current.density
    val say by rememberUpdatedState(onText)
    var shown by remember { mutableStateOf<UInt?>(null) }
    AndroidView(
        { context ->
            val style = EditorStyle(
                colors.foreground.toArgb(), colors.foreground.copy(alpha = 0.25f).toArgb(), colors.primary.toArgb(), density,
            )
            RichEdit(context, style).apply {
                layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
                typeface = ResourcesCompat.getFont(context, com.runovahq.app.design.R.font.inter)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
                setLineSpacing(0f, 1.18f)
                setTextColor(style.ink)
                setHintTextColor(colors.mutedForeground.copy(alpha = 0.75f).toArgb())
                highlightColor = colors.primary.copy(alpha = 0.28f).toArgb()
                minHeight = (140 * density).toInt()
                gravity = android.view.Gravity.TOP
                handle.field = this
                onState = { handle.state = it }
                this.onText = { say(it) }
            }
        },
        modifier.fillMaxWidth(),
        onRelease = { if (handle.field === it) handle.field = null },
    ) { field ->
        field.hint = hint
        if (shown != revision) {
            shown = revision
            field.show(text)
        }
    }
}

/** The marks, as buttons above the keyboard. */
@Composable
fun EditorBar(handle: EditorHandle, modifier: Modifier = Modifier, lead: (@Composable () -> Unit)? = null) {
    var linking by remember { mutableStateOf<String?>(null) }
    val state = handle.state
    Row(
        modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (lead != null) {
            lead()
            Gap()
        }
        for ((mark, icon, label) in listOf(
            Triple(Mark.BOLD, RunovaIcons.Bold, "Bold"),
            Triple(Mark.ITALIC, RunovaIcons.Italic, "Italic"),
            Triple(Mark.UNDERLINE, RunovaIcons.Underline, "Underline"),
            Triple(Mark.STRIKE, RunovaIcons.Strike, "Strike through"),
        )) RoundButton(icon, label, isPlain = true, isOn = mark in state.marks) { handle.toggle(mark) }
        Gap()
        for ((kind, icon, label) in listOf(
            Triple(LineKind.BULLET, RunovaIcons.Processes, "List"),
            Triple(LineKind.NUMBER, RunovaIcons.Numbers, "Numbered list"),
            Triple(LineKind.QUOTE, RunovaIcons.Quote, "Quote"),
        )) RoundButton(icon, label, isPlain = true, isOn = state.kind == kind) { handle.toggle(kind) }
        RoundButton(RunovaIcons.Link, "Link", isPlain = true, isOn = state.link != null) { linking = state.link ?: "" }
    }
    LinkForm(linking, { linking = null }) { handle.link(it) }
}

@Composable
private fun Gap() = Box(
    Modifier.padding(horizontal = 6.dp).width(1.dp).height(20.dp).background(RunovaTheme.colors.foreground.copy(alpha = 0.12f)),
)

/** What somebody typed as the address a link leads to. One without a beginning gets `https://`. */
fun linkOf(typed: String): String? {
    val text = typed.trim()
    val lower = text.lowercase()
    return when {
        text.isEmpty() || text.any { it.isWhitespace() || it.isISOControl() } -> null
        listOf("https://", "http://", "mailto:").any { lower.startsWith(it) && lower.length > it.length } -> text
        ':' in text.substringBefore('/').substringBefore('.') -> null
        '@' in text -> "mailto:$text"
        '.' in text.trim('.') -> "https://$text"
        else -> null
    }
}

@Composable
private fun LinkForm(open: String?, onDismiss: () -> Unit, onLink: (String) -> Unit) {
    MailForm(open, { if (it.isEmpty()) "Add a link" else "Change the link" }, onDismiss) { start ->
        var typed by remember(start) { mutableStateOf(start) }
        val focus = remember { FocusRequester() }
        LaunchedEffect(Unit) { focus.requestFocus() }
        val address = linkOf(typed)
        val finish = { to: String ->
            onDismiss()
            onLink(to)
        }
        RunovaTextField(
            typed, { typed = it }, "https://example.com",
            label = "Address", keyboard = KeyboardType.Uri, focus = focus, onDone = { address?.let(finish) },
        )
        Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (start.isEmpty()) {
                RunovaButton("Cancel", onDismiss, Modifier.weight(1f), kind = ButtonKind.Soft)
            } else {
                RunovaButton("Take it away", { finish("") }, Modifier.weight(1f), kind = ButtonKind.Danger)
            }
            RunovaButton("Save", { address?.let(finish) }, Modifier.weight(1f), enabled = address != null)
        }
    }
}
