package com.runovahq.mail.ui

import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import androidx.activity.ComponentActivity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import uniffi.runova_mail.LineKind
import uniffi.runova_mail.Run

/** The editor as a keyboard drives it. Its text is written as in [wordsOf]. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = android.app.Application::class)
class RichEditTest {
    private lateinit var field: RichEdit
    private lateinit var keyboard: InputConnection
    private val said = mutableListOf<String>()
    private var state = EditorState()

    @Before
    fun open() {
        val activity = Robolectric.buildActivity(ComponentActivity::class.java).setup().get()
        field = RichEdit(activity, EditorStyle(0xFF000000.toInt(), 0x40000000, 0xFF00AA00.toInt(), 1f))
        activity.setContentView(field)
        field.requestFocus()
        field.onText = { said += wordsOf(it) }
        field.onState = { state = it }
        keyboard = field.onCreateInputConnection(EditorInfo())
    }

    private fun type(text: String) = text.forEach { keyboard.commitText(it.toString(), 1) }

    private fun erase(times: Int = 1) = repeat(times) { keyboard.deleteSurroundingText(1, 0) }

    private val words get() = wordsOf(field.read())

    @Test
    fun itStartsWithWhatItIsGiven() {
        val marked = Run("bold", true, false, false, false, null)
        val link = Run("here", false, true, false, false, "https://example.org")
        val text = rich(
            line("Hello"),
            uniffi.runova_mail.Line(LineKind.BULLET, listOf(plain("one "), marked)),
            uniffi.runova_mail.Line(LineKind.BULLET, listOf(link)),
            line("", LineKind.NUMBER),
            line("said", LineKind.QUOTE),
            line(""),
        )

        field.show(text)

        assertEquals(text, field.read())
        assertEquals("Hello|- one *bold*|- [_here_](https://example.org)|1. |> said|", words)
        assertEquals(emptyList<String>(), said)
    }

    @Test
    fun whatIsTypedIsSaid() {
        field.show(rich(line("")))
        type("Hi\nSam")
        assertEquals("Hi|Sam", words)
        assertEquals("Hi|Sam", said.last())
    }

    @Test
    fun aMarkIsPutOnWhatIsSelected() {
        field.show(rich(line("one two three")))
        field.setSelection(4, 7)
        field.toggle(Mark.BOLD)
        assertEquals("one *two* three", said.last())
        field.setSelection(0, 13)
        field.toggle(Mark.ITALIC)
        assertEquals("_one __*two*__ three_", words)

        field.setSelection(5, 6)
        assertEquals(setOf(Mark.BOLD, Mark.ITALIC), state.marks)
        field.toggle(Mark.BOLD)
        assertEquals("_one __*t*__w__*o*__ three_", words)
    }

    @Test
    fun aMarkIsChosenForWhatComesNext() {
        field.show(rich(line("one ")))
        field.setSelection(4)
        field.toggle(Mark.BOLD)
        assertEquals(setOf(Mark.BOLD), state.marks)
        type("two")
        assertEquals("one *two*", words)

        field.toggle(Mark.BOLD)
        assertEquals(emptySet<Mark>(), state.marks)
        type(" three")
        assertEquals("one *two* three", words)
    }

    @Test
    fun aChosenMarkIsForgottenWhenTheCursorGoesElsewhere() {
        field.show(rich(line("one")))
        field.setSelection(3)
        field.toggle(Mark.BOLD)
        field.setSelection(0)
        type("x")
        assertEquals("xone", words)
    }

    @Test
    fun aMarkWorksWithAKeyboardThatWritesWholeWords() {
        field.show(rich(line("say ")))
        field.setSelection(4)
        field.toggle(Mark.BOLD)
        // What most keyboards do: the word grows until a space ends it.
        for (part in listOf("h", "he", "hey")) keyboard.setComposingText(part, 1)
        keyboard.finishComposingText()
        assertEquals("say *hey*", words)

        field.toggle(Mark.BOLD)
        for (part in listOf(" y", " yo", " you")) keyboard.setComposingText(part, 1)
        assertEquals("say *hey* you", words)
    }

    @Test
    fun theLineOfAKeyboardUnderAWordIsNoMark() {
        field.show(rich(line("")))
        keyboard.setComposingText("hello", 1)
        assertEquals("hello", words)
    }

    @Test
    fun aListIsMadeOfTheLinesThatAreSelected() {
        field.show(rich(line("one"), line("two"), line("three")))
        field.setSelection(1, 5)
        field.toggle(LineKind.BULLET)
        assertEquals("- one|- two|three", said.last())
        assertEquals(LineKind.BULLET, state.kind)
        field.toggle(LineKind.NUMBER)
        assertEquals("1. one|1. two|three", words)
        field.toggle(LineKind.NUMBER)
        assertEquals("one|two|three", words)
    }

    @Test
    fun enterGoesOnWithTheListAndAnEmptyLineEndsIt() {
        field.show(rich(line("one")))
        field.setSelection(3)
        field.toggle(LineKind.BULLET)
        type("\ntwo\n")
        assertEquals("- one|- two|- ", words)
        type("\n")
        assertEquals("- one|- two|", words)
        type("after")
        assertEquals("- one|- two|after", words)
    }

    @Test
    fun erasingAtTheStartOfALineTakesItsMarkFirst() {
        field.show(rich(line("one"), line("two", LineKind.BULLET)))
        field.setSelection(5)
        erase()
        assertEquals("one|two", words)
        erase()
        assertEquals("onetwo", words)
    }

    @Test
    fun theVeryFirstLineLosesItsMarkToo() {
        field.show(rich(line("", LineKind.NUMBER)))
        field.setSelection(field.text.length)
        erase()
        assertEquals("", words)
        assertEquals(LineKind.PLAIN, state.kind)
    }

    @Test
    fun aDashMakesAList() {
        field.show(rich(line("")))
        type("- one\n")
        assertEquals("- one|- ", words)
        erase()
        type("1. two")
        assertEquals("- one|1. two", words)
        type("\n")
        erase()
        type("> three")
        assertEquals("- one|1. two|> three", words)
    }

    @Test
    fun aDashInTheMiddleIsADash() {
        field.show(rich(line("a")))
        field.setSelection(1)
        type(" - b")
        assertEquals("a - b", words)
    }

    @Test
    fun severalLinesArePastedIntoAList() {
        field.show(rich(line("one", LineKind.BULLET), line("end")))
        field.setSelection(4)
        keyboard.commitText("\ntwo\nthree", 1)
        assertEquals("- one|- two|- three|end", words)
    }

    @Test
    fun linesThatGrowTogetherKeepTheKindOfTheFirst() {
        field.show(rich(line("one", LineKind.BULLET), line("two", LineKind.QUOTE), line("three")))
        field.text.delete(2, field.text.toString().indexOf("ee"))
        assertEquals("- oee", words)
    }

    @Test
    fun everythingCanBeErased() {
        field.show(rich(line("one", LineKind.BULLET), line("two", LineKind.NUMBER)))
        field.selectAll()
        keyboard.commitText("", 1)
        assertEquals("", words)
        type("new")
        assertEquals("new", words)
    }

    @Test
    fun aMarkGoesWithItsLastLetter() {
        field.show(rich(line("a")))
        field.setSelection(1)
        field.toggle(Mark.BOLD)
        type("b")
        erase()
        type("c")
        assertEquals("ac", words)
    }

    @Test
    fun aLinkIsMadeChangedAndTakenAway() {
        field.show(rich(line("see the map")))
        field.setSelection(8, 11)
        field.link("https://example.org")
        assertEquals("see the [map](https://example.org)", said.last())

        field.setSelection(9)
        assertEquals("https://example.org", state.link)
        field.link("https://example.com")
        assertEquals("see the [map](https://example.com)", words)

        field.setSelection(9)
        field.link("")
        assertEquals("see the map", words)
        assertNull(state.link)
    }

    @Test
    fun whatIsWrittenAfterALinkIsNotPartOfIt() {
        field.show(rich(line("")))
        field.link("https://example.org")
        type(" now")
        assertEquals("[https://example.org](https://example.org) now", words)
    }

    @Test
    fun wordsAreCorrectedWithoutLosingTheirMark() {
        field.show(rich(line("")))
        field.toggle(Mark.BOLD)
        type("teh")
        keyboard.setComposingRegion(0, 3)
        keyboard.commitText("the", 1)
        assertEquals("*the*", words)
    }

    @Test
    fun whatSomebodyTypesAsAnAddressLeadsSomewhere() {
        assertEquals("https://example.org", linkOf(" example.org "))
        assertEquals("http://example.org/a?b=c", linkOf("http://example.org/a?b=c"))
        assertEquals("mailto:kim@example.org", linkOf("kim@example.org"))
        assertEquals("https://example.org:8443/a", linkOf("example.org:8443/a"))
        for (bad in listOf("", "word", "javascript:alert(1)", "https://", "two words.org", "intent://x#Intent;end", ".")) {
            assertNull(bad, linkOf(bad))
        }
    }
}
