package com.runovahq.app.ui

import android.content.Context
import android.graphics.Typeface
import android.view.View
import android.widget.ScrollView
import android.widget.TextView
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.res.ResourcesCompat
import androidx.core.view.doOnLayout
import com.runovahq.app.design.ChipTone
import com.runovahq.app.design.RunovaChip
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaScreen
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTokens
import kotlinx.coroutines.delay
import uniffi.runova_ffi.TerminalCopyView

private const val TEXT_SP = 12f
private const val SIDE_DP = 14
private const val END_DP = 12

/**
 * All the terminal printed, holding still and wrapped to the phone, to select any part of. The
 * platform's own text view draws it: it stays quick with thousands of lines and brings the
 * handles, the loupe and the menu people know.
 */
@Composable
internal fun TerminalCopyPage(copy: TerminalCopyView, onDone: () -> Unit) {
    val clipboard = LocalClipboardManager.current
    var copied by remember { mutableStateOf(false) }
    LaunchedEffect(copied) {
        if (copied) {
            delay(1600)
            copied = false
        }
    }
    RunovaScreen(
        "Copy text",
        subtitle = "Hold and drag to select a part",
        onBack = onDone,
        trailing = {
            if (copy.text.isNotEmpty()) {
                RunovaChip(
                    if (copied) "Copied" else "Copy all",
                    {
                        clipboard.setText(AnnotatedString(copy.text))
                        copied = true
                    },
                    Modifier.padding(end = 6.dp),
                    icon = if (copied) RunovaIcons.Check else RunovaIcons.Copy,
                    tone = ChipTone.Primary,
                )
            }
        },
    ) {
        val theme = RunovaTokens.Terminal
        Box(Modifier.weight(1f).fillMaxWidth().background(theme.background)) {
            if (copy.text.isEmpty()) {
                RunovaText("There is no text here yet.", Modifier.align(Alignment.Center), color = theme.foreground.copy(alpha = 0.55f))
            } else {
                AndroidView(
                    { selectableText(it, copy, theme.foreground.toArgb(), RunovaTokens.Dark.primary.copy(alpha = 0.35f).toArgb()) },
                    Modifier.fillMaxSize(),
                )
            }
        }
    }
}

private fun selectableText(context: Context, copy: TerminalCopyView, ink: Int, highlight: Int): View {
    val density = context.resources.displayMetrics.density
    val side = (SIDE_DP * density).toInt()
    val end = (END_DP * density).toInt()
    val text = TextView(context).apply {
        typeface = ResourcesCompat.getFont(context, com.runovahq.app.design.R.font.jetbrains_mono) ?: Typeface.MONOSPACE
        textSize = TEXT_SP
        setLineSpacing(0f, 1.1f)
        setTextColor(ink)
        highlightColor = highlight
        setPadding(side, end, side, end)
        setTextIsSelectable(true)
        text = copy.text
    }
    return ScrollView(context).apply {
        isFillViewport = true
        addView(text)
        // Opens on the part of the terminal that was on show.
        doOnLayout {
            val from = copy.shownFrom.toInt().coerceAtMost(copy.text.length)
            val layout = text.layout ?: return@doOnLayout
            scrollTo(0, layout.getLineTop(layout.getLineForOffset(from)))
        }
    }
}
