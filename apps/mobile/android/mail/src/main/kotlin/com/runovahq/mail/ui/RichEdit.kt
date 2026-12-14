package com.runovahq.mail.ui

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Typeface
import android.text.Editable
import android.text.InputType
import android.text.Layout
import android.text.Spannable
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.TextPaint
import android.text.TextWatcher
import android.text.style.LeadingMarginSpan
import android.text.style.StrikethroughSpan
import android.text.style.StyleSpan
import android.text.style.UnderlineSpan
import android.text.style.CharacterStyle
import android.text.style.UpdateAppearance
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import uniffi.runova_mail.Line
import uniffi.runova_mail.LineKind
import uniffi.runova_mail.RichText
import uniffi.runova_mail.Run

/** What letters can be marked with. Each has a span of its own, as the keyboard underlines words too. */
enum class Mark { BOLD, ITALIC, UNDERLINE, STRIKE }

private interface Marked {
    val mark: Mark
}

private class BoldSpan : StyleSpan(Typeface.BOLD), Marked {
    override val mark get() = Mark.BOLD
}

private class ItalicSpan : StyleSpan(Typeface.ITALIC), Marked {
    override val mark get() = Mark.ITALIC
}

private class LineSpan : UnderlineSpan(), Marked {
    override val mark get() = Mark.UNDERLINE
}

private class StrikeSpan : StrikethroughSpan(), Marked {
    override val mark get() = Mark.STRIKE
}

private fun spanOf(mark: Mark): Any = when (mark) {
    Mark.BOLD -> BoldSpan()
    Mark.ITALIC -> ItalicSpan()
    Mark.UNDERLINE -> LineSpan()
    Mark.STRIKE -> StrikeSpan()
}

/** A link is only looked at while somebody writes. Pressing it puts the cursor there. */
private class LinkSpan(val address: String, private val color: Int) : CharacterStyle(), UpdateAppearance {
    override fun updateDrawState(paint: TextPaint) {
        paint.color = color
    }
}

/** The colors and sizes that the marks beside the lines are drawn with. */
class EditorStyle(val ink: Int, val quiet: Int, val accent: Int, val density: Float)

/** The bullet, the number or the bar before a line. */
private class LineMark(private val kind: LineKind, private val number: Int, private val style: EditorStyle) : LeadingMarginSpan {
    override fun getLeadingMargin(first: Boolean): Int = ((if (kind == LineKind.QUOTE) 16 else 26) * style.density).toInt()

    override fun drawLeadingMargin(
        canvas: Canvas, paint: Paint, x: Int, dir: Int, top: Int, baseline: Int, bottom: Int,
        text: CharSequence, start: Int, end: Int, first: Boolean, layout: Layout,
    ) {
        val (color, kept) = paint.color to paint.style
        paint.style = Paint.Style.FILL
        when (kind) {
            LineKind.QUOTE -> {
                paint.color = style.quiet
                val width = 3 * style.density
                canvas.drawRoundRect(x.toFloat(), top.toFloat(), x + dir * width, bottom.toFloat(), width / 2, width / 2, paint)
            }
            LineKind.BULLET -> if (first) {
                paint.color = style.accent
                canvas.drawCircle(x + dir * 12 * style.density, (top + bottom) / 2f, 2.6f * style.density, paint)
            }
            LineKind.NUMBER -> if (first) {
                paint.color = style.accent
                val words = "$number."
                canvas.drawText(words, x + dir * (21 * style.density - paint.measureText(words)), baseline.toFloat(), paint)
            }
            LineKind.PLAIN -> Unit
        }
        paint.color = color
        paint.style = kept
    }
}

/**
 * Stands at the start of each line with a mark. Android draws nothing beside an empty last line, and
 * deleting it is how a line loses its mark, also at the very start of the text.
 */
private const val HOLDER = '​'

private fun String.isHolder() = isEmpty() || (length == 1 && this[0] == HOLDER)

/** Where the cursor is, for the buttons. */
data class EditorState(val marks: Set<Mark> = emptySet(), val kind: LineKind = LineKind.PLAIN, val link: String? = null)

/** The platform's own text field with the marks a letter can have. */
@SuppressLint("ViewConstructor", "AppCompatCustomView")
class RichEdit(context: Context, private val style: EditorStyle) : EditText(context) {
    var onText: (RichText) -> Unit = {}
    var onState: (EditorState) -> Unit = {}

    private var kinds = mutableListOf(LineKind.PLAIN)

    /** Marks for the next letters, chosen with nothing selected. */
    private var chosen: Set<Mark>? = null

    /** The app changes the text itself, and nobody typed. */
    private var isOwn = false
    private var isReady = false

    init {
        background = null
        setPadding(0, 0, 0, 0)
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or
            InputType.TYPE_TEXT_FLAG_CAP_SENTENCES or InputType.TYPE_TEXT_FLAG_AUTO_CORRECT
        addTextChangedListener(Watcher())
        isReady = true
    }

    private inline fun own(change: () -> Unit) {
        val before = isOwn
        isOwn = true
        try {
            change()
        } finally {
            isOwn = before
        }
    }

    // What is in it

    fun show(text: RichText) {
        val built = SpannableStringBuilder()
        // Put on at the end, as a mark would grow along with the text otherwise.
        val marks = mutableListOf<Triple<Any, Int, Int>>()
        kinds = text.lines.map { it.kind }.toMutableList().ifEmpty { mutableListOf(LineKind.PLAIN) }
        text.lines.forEachIndexed { index, line ->
            if (index > 0) built.append('\n')
            if (line.kind != LineKind.PLAIN) built.append(HOLDER)
            for (run in line.runs) {
                val start = built.length
                built.append(run.text)
                for (mark in marksOf(run)) marks += Triple(spanOf(mark), start, built.length)
                run.link?.let { marks += Triple(LinkSpan(it, style.accent), start, built.length) }
            }
        }
        for ((span, start, end) in marks) {
            if (start < end) built.setSpan(span, start, end, if (span is LinkSpan) Spanned.SPAN_EXCLUSIVE_EXCLUSIVE else Spanned.SPAN_EXCLUSIVE_INCLUSIVE)
        }
        own {
            setText(built, BufferType.EDITABLE)
            drawLines()
        }
        tell()
    }

    private fun marksOf(run: Run): Set<Mark> = buildSet {
        if (run.bold) add(Mark.BOLD)
        if (run.italic) add(Mark.ITALIC)
        if (run.underline) add(Mark.UNDERLINE)
        if (run.strike) add(Mark.STRIKE)
    }

    fun read(): RichText {
        val text = text
        val lines = mutableListOf<Line>()
        eachLine { index, start, end ->
            val runs = mutableListOf<Run>()
            var at = start
            while (at < end) {
                val next = minOf(
                    text.nextSpanTransition(at, end, Marked::class.java),
                    text.nextSpanTransition(at, end, LinkSpan::class.java),
                )
                val words = text.substring(at, next).replace(HOLDER.toString(), "")
                val marks = marksAt(at, next)
                val link = text.getSpans(at, next, LinkSpan::class.java).firstOrNull()?.address
                val run = Run(words, Mark.BOLD in marks, Mark.ITALIC in marks, Mark.UNDERLINE in marks, Mark.STRIKE in marks, link)
                val last = runs.lastOrNull()
                if (last != null && last.copy(text = "") == run.copy(text = "")) {
                    runs[runs.lastIndex] = last.copy(text = last.text + words)
                } else if (words.isNotEmpty()) {
                    runs += run
                }
                at = next
            }
            lines += Line(kinds[index], runs)
        }
        return RichText(lines)
    }

    private fun marksAt(start: Int, end: Int): Set<Mark> =
        text.getSpans(start, end, Marked::class.java)
            .filter { text.getSpanStart(it) <= start && text.getSpanEnd(it) >= end && text.getSpanStart(it) < text.getSpanEnd(it) }
            .map { it.mark }.toSet()

    private inline fun eachLine(run: (index: Int, start: Int, end: Int) -> Unit) {
        var start = 0
        var index = 0
        while (true) {
            val end = text.indexOf('\n', start).let { if (it < 0) text.length else it }
            run(index, start, end)
            if (end == text.length) return
            start = end + 1
            index += 1
        }
    }

    private fun lineAt(place: Int): Int = text.subSequence(0, place).count { it == '\n' }

    // Changing it with the buttons

    fun toggle(mark: Mark) {
        val (start, end) = selectionStart to selectionEnd
        if (start < 0) return
        if (start == end) {
            val now = chosen ?: marksAtCursor(start)
            chosen = if (mark in now) now - mark else now + mark
            // What the keyboard is in the middle of would be replaced as a whole otherwise.
            context.getSystemService(InputMethodManager::class.java)?.restartInput(this)
        } else {
            put(mark, start, end, mark !in marksAt(start, end))
            onText(read())
        }
        tell()
    }

    private fun marksAtCursor(place: Int): Set<Mark> = if (place == 0) emptySet() else marksAt(place - 1, place)

    /** Sets or takes away one mark, and leaves what is around it as it was. */
    private fun put(mark: Mark, start: Int, end: Int, isOn: Boolean) {
        var (from, to) = start to end
        for (span in text.getSpans(start, end, Marked::class.java)) {
            if (span.mark != mark) continue
            val (first, last) = text.getSpanStart(span) to text.getSpanEnd(span)
            text.removeSpan(span)
            if (isOn) {
                from = minOf(from, first)
                to = maxOf(to, last)
            } else {
                if (first < start) text.setSpan(spanOf(mark), first, start, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                if (last > end) text.setSpan(spanOf(mark), end, last, Spanned.SPAN_EXCLUSIVE_INCLUSIVE)
            }
        }
        if (isOn && from < to) text.setSpan(spanOf(mark), from, to, Spanned.SPAN_EXCLUSIVE_INCLUSIVE)
    }

    /** Makes the lines that are selected of this kind, or plain when they are that already. */
    fun toggle(kind: LineKind) {
        if (selectionStart < 0) return
        val lines = lineAt(selectionStart)..lineAt(selectionEnd)
        val next = if (lines.all { kinds[it] == kind }) LineKind.PLAIN else kind
        for (line in lines) kinds[line] = next
        own(::drawLines)
        onText(read())
        tell()
    }

    /** Makes a link of what is selected, or puts the address itself there. An empty one takes it away. */
    fun link(address: String) {
        var (start, end) = selectionStart to selectionEnd
        if (start < 0) return
        val old = text.getSpans(start, end, LinkSpan::class.java)
        if (start == end) old.firstOrNull()?.let {
            start = text.getSpanStart(it)
            end = text.getSpanEnd(it)
        }
        for (span in old) text.removeSpan(span)
        if (address.isNotEmpty()) {
            if (start == end) {
                own { text.insert(start, address) }
                end = start + address.length
            }
            text.setSpan(LinkSpan(address, style.accent), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            setSelection(end)
        }
        onText(read())
        tell()
    }

    // Typing

    private inner class Watcher : TextWatcher {
        private var removed = ""

        override fun beforeTextChanged(s: CharSequence, start: Int, count: Int, after: Int) {
            if (!isOwn) removed = s.substring(start, start + count)
        }

        override fun onTextChanged(s: CharSequence, start: Int, before: Int, count: Int) {
            if (isOwn) return
            val added = s.substring(start, start + count)
            val line = lineAt(start)
            val (gone, came) = removed.count { it == '\n' } to added.count { it == '\n' }
            val kind = kinds[line]
            repeat(gone) { kinds.removeAt(line + 1) }
            repeat(came) { kinds.add(line + 1, kind) }
            // The marks of the next letters are for those that are new, and not for the word they are in.
            chosen?.let { wanted ->
                val from = start + added.commonPrefixWith(removed).length
                if (from < start + count) for (mark in Mark.entries) put(mark, from, start + count, mark in wanted)
            }
            change = Change(start, removed, added, line)
        }

        override fun afterTextChanged(s: Editable) {
            if (isOwn) return
            change?.let { own { tidy(it) } }
            change = null
            onText(read())
            tell()
        }
    }

    private class Change(val start: Int, val removed: String, val added: String, val line: Int)

    private var change: Change? = null

    /** What typing means for the lines, once it is in the text. */
    private fun tidy(change: Change) {
        val line = change.line
        val isMarked = kinds[line] != LineKind.PLAIN
        val lost = HOLDER in change.removed && HOLDER !in change.added
        if (lost && isMarked && ('\n' !in change.removed || wordsOf(line).isEmpty())) kinds[line] = LineKind.PLAIN
        // What is left of a mark without its words would come back with the next letter.
        for (span in text.getSpans(0, text.length, Marked::class.java)) {
            if (text.getSpanStart(span) == text.getSpanEnd(span)) text.removeSpan(span)
        }
        if (change.added == "\n" && isMarked && wordsOf(line).isHolder() && wordsOf(line + 1).isHolder()) {
            // Enter in an empty line of a list ends the list.
            text.delete(change.start, change.start + 1)
            kinds.removeAt(line + 1)
            kinds[line] = LineKind.PLAIN
        }
        if (change.added == " " && kinds[line] == LineKind.PLAIN) {
            val kind = when (wordsOf(line)) {
                "- ", "* " -> LineKind.BULLET
                "1. ", "1) " -> LineKind.NUMBER
                "> " -> LineKind.QUOTE
                else -> null
            }
            if (kind != null) {
                val start = startOf(line)
                text.delete(start, change.start + 1)
                kinds[line] = kind
            }
        }
        drawLines()
    }

    private fun startOf(line: Int): Int {
        eachLine { index, start, _ -> if (index == line) return start }
        return text.length
    }

    private fun wordsOf(line: Int): String {
        eachLine { index, start, end -> if (index == line) return text.substring(start, end) }
        return ""
    }

    /** Puts the marks beside the lines, and their holders into them. */
    private fun drawLines() {
        for (index in kinds.indices) {
            val (start, words) = startOf(index) to wordsOf(index)
            val isMarked = kinds[index] != LineKind.PLAIN
            if (isMarked && HOLDER !in words) {
                val cursor = selectionStart
                text.insert(start, HOLDER.toString())
                if (cursor == start && hasFocus()) setSelection(start + 1)
            }
            if (!isMarked && HOLDER in words) {
                for (at in words.indices.reversed()) if (words[at] == HOLDER) text.delete(start + at, start + at + 1)
            }
        }
        for (span in text.getSpans(0, text.length, LineMark::class.java)) text.removeSpan(span)
        var number = 0
        eachLine { index, start, end ->
            val kind = kinds[index]
            number = if (kind == LineKind.NUMBER) number + 1 else 0
            if (kind != LineKind.PLAIN) {
                val to = if (end < text.length) end + 1 else end
                text.setSpan(LineMark(kind, number, style), start, to, Spannable.SPAN_PARAGRAPH)
            }
        }
    }

    override fun onSelectionChanged(start: Int, end: Int) {
        super.onSelectionChanged(start, end)
        if (!isReady || isOwn) return
        if (change == null) chosen = null
        tell()
    }

    private fun tell() {
        val (start, end) = selectionStart to selectionEnd
        if (start < 0) return onState(EditorState())
        val marks = chosen ?: if (start == end) marksAtCursor(start) else marksAt(start, end)
        val link = text.getSpans(start, end, LinkSpan::class.java).firstOrNull()?.address
        onState(EditorState(marks, kinds.getOrElse(lineAt(start)) { LineKind.PLAIN }, link))
    }

    /** Colors and sizes from another page would not go out, so they do not come in either. */
    override fun onTextContextMenuItem(id: Int): Boolean =
        super.onTextContextMenuItem(if (id == android.R.id.paste) android.R.id.pasteAsPlainText else id)
}
