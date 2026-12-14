package com.runovahq.mail.ui

import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.input.key.Key
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config
import uniffi.runova_mail.Below
import uniffi.runova_mail.ComposerFileView
import uniffi.runova_mail.Doubt
import uniffi.runova_mail.FileKind
import uniffi.runova_mail.LineKind
import uniffi.runova_mail.PersonView
import uniffi.runova_mail.SaveState

class ComposerScreenTest : ScreenTest() {
    private val stranger = PersonView("sol@example.net", "sol@example.net", "S", 4u, false)

    private val editor: RichEdit get() {
        fun find(view: View): RichEdit? = view as? RichEdit
            ?: (view as? ViewGroup)?.let { group -> (0 until group.childCount).firstNotNullOfOrNull { find(group.getChildAt(it)) } }
        return find(compose.activity.window.decorView)!!
    }

    private fun type(text: String) = compose.runOnUiThread {
        val keyboard = editor.onCreateInputConnection(EditorInfo())
        text.forEach { keyboard.commitText(it.toString(), 1) }
    }

    private fun field(name: String) = compose.onNodeWithContentDescription(name)

    @Test
    fun aLetterIsWrittenAndSent() {
        show(mailView(composer = composer()))
        snapshot("composer-new")
        field("To").assertIsFocused()

        field("To").write("noor@example.org,")
        assertAsked("setPeople TO [noor@example.org]")
        field("Subject").write("Keys")
        type("Hi")
        assertAsked("setSubject Keys", "setText H", "setText Hi")

        tap("Send")
        assertAsked("send null")
    }

    @Test
    fun whatIsTypedButNotFinishedIsSentToo() {
        show(mailView(composer = composer()))
        field("To").write("lee@example.org")
        tap("Send")
        assertAsked("setPeople TO [lee@example.org]", "send null")
    }

    @Test
    fun somebodyThePhoneKnowsIsSuggested() {
        fake.answers["suggest"] = listOf(noor, lee)
        show(mailView(composer = composer()))
        field("To").write("n")
        compose.mainClock.advanceTimeBy(200)
        compose.waitForIdle()
        snapshot("composer-suggest")

        tap("noor@example.org")
        assertAsked("setPeople TO [Noor Haddad:noor@example.org]")
        compose.onNodeWithText("lee@example.org").assertDoesNotExist()
    }

    @Test
    fun severalPeopleArePasted() {
        show(mailView(composer = composer()))
        field("To").write("Noor Haddad <noor@example.org>; lee@example.org, not an address")
        snapshot("composer-people")
        compose.waitForIdle()
        assertTrue(asked.first(), asked.first().startsWith("setPeople TO [Noor Haddad:noor@example.org,lee@example.org,"))
    }

    @Test
    fun peopleAreTakenOutAgain() {
        show(mailView(composer = composer { copy(to = listOf(noor, stranger)) }))
        press("Remove noor@example.org")
        assertAsked("setPeople TO [sol@example.net]")

        field("To").performClick()
        field("To").performKeyInput { pressKey(Key.Backspace) }
        assertAsked("setPeople TO []")
    }

    @Test
    fun copiesAreAskedForWhenNeeded() {
        show(mailView(composer = composer()))
        compose.onNodeWithText("Cc").assertDoesNotExist()
        press("Show Cc and Bcc")
        field("Bcc").write("kim@example.com ")
        assertAsked("setPeople BCC [kim@example.com]")
    }

    @Test
    fun theButtonsMarkTheText() {
        show(mailView(composer = composer { copy(to = listOf(noor), subject = "Things to bring") }), dark = false)
        press("Bold")
        type("Please")
        press("Bold")
        type(" bring:\n")
        press("List")
        type("bread\ncheese")
        snapshot("composer-text-light")

        assertEquals("*Please* bring:|- bread|- cheese", wordsOf(editor.read()))
        assertEquals("setText *Please* bring:|- bread|- cheese", asked.last())
    }

    @Test
    fun aLinkIsPutIn() {
        show(mailView(composer = composer { copy(text = rich(line("see the map")), to = listOf(noor)) }))
        compose.runOnUiThread { editor.setSelection(8, 11) }
        press("Link")
        field("Address").write("example.org")
        snapshot("composer-link")
        tap("Save")
        assertAsked("setText see the [map](https://example.org)")
    }

    @Test
    fun nothingIsChangedUnderSomebodysFingers() {
        show(mailView(composer = composer { copy(to = listOf(noor)) }))
        type("Hello")
        field("Subject").write("Mine")

        view = mailView(composer = composer { copy(to = emptyList(), subject = "Old", state = SaveState.SAVED) })
        compose.waitForIdle()
        assertEquals("Hello", wordsOf(editor.read()))
        field("Subject").assertTextContains("Mine")
        compose.onNodeWithText("Saved as a draft").assertExists()

        view = mailView(composer = composer { copy(subject = "Theirs", text = rich(line("From there")), revision = 1u) })
        compose.waitForIdle()
        assertEquals("From there", wordsOf(editor.read()))
        field("Subject").assertTextContains("Theirs")
    }

    @Test
    fun anotherLetterStartsWithItsOwnFields() {
        show(mailView(composer = composer { copy(to = listOf(noor)) }))
        type("Hello")
        view = mailView(composer = composer { copy(id = "d2", to = listOf(lee)) })
        compose.waitForIdle()
        assertEquals("", wordsOf(editor.read()))
    }

    @Test
    fun filesAreAddedAndTakenOff() {
        val files = listOf(
            ComposerFileView("k1", "House rules.pdf", 248_000, FileKind.PDF, false),
            ComposerFileView("k2", "Garden.mov", 18_200_000, FileKind.VIDEO, true),
        )
        compose.mainClock.autoAdvance = false
        show(mailView(composer = composer { copy(to = listOf(noor), subject = "Files", files = files) }))
        compose.mainClock.advanceTimeBy(600)
        snapshot("composer-files")
        compose.mainClock.autoAdvance = true

        press("Take House rules.pdf off")
        press("Attach")
        compose.mainClock.advanceTimeBy(600)
        snapshot("composer-attach")
        tap("Photos and videos")
        press("Attach")
        tap("Files")
        press("Attach")
        tap("Take a photo")
        assertAsked("detach k1", "pickPhotos", "pickFiles", "takePhoto")
    }

    @Test
    fun anAnswerShowsWhatItAnswers() {
        fake.answers["below"] = Below("On Monday Noor Haddad wrote: the keys are in the box.", false)
        show(
            mailView(
                composer = composer {
                    copy(to = listOf(noor), subject = "Re: Keys", hasQuote = true, isAnswer = true, identities = listOf(home, office))
                },
            ),
        )
        snapshot("composer-answer")
        assertEquals(false, page!!.mayLoad)
        tap("Leave out the message below")
        assertAsked("removeQuote")

        tap("sam@example.com")
        compose.waitForIdle()
        snapshot("composer-from")
        tap("office@example.com")
        assertAsked("setFrom office@example.com")
    }

    @Test
    fun itIsSentLater() {
        show(mailView(composer = composer { copy(to = listOf(noor)) }))
        press("More")
        tap("Send later")
        compose.waitForIdle()
        snapshot("composer-later")
        tap("Tomorrow morning")
        assertAsked("send ${at("2026-12-15T08:00")}")
    }

    @Test
    fun itIsThrownAway() {
        show(mailView(composer = composer()))
        press("More")
        tap("Throw it away")
        assertAsked("discardDraft")
    }

    @Test
    fun leavingKeepsIt() {
        show(mailView(composer = composer()))
        field("To").write("lee@example.org")
        press("Close and keep as a draft")
        assertAsked("setPeople TO [lee@example.org]", "closeComposer")
        goBack()
        assertAsked("closeComposer")
    }

    @Test
    fun whatItDoubtsIsAsked() {
        show(mailView(composer = composer { copy(doubt = Doubt.NO_FILE, to = listOf(noor)) }))
        snapshot("composer-doubt")
        tap("Send it")
        assertAsked("answerDoubt true")
        tap("Go back")
        assertAsked("answerDoubt false")
    }

    @Test
    fun twoThatDifferAreChosenFrom() {
        show(mailView(composer = composer { copy(state = SaveState.CONFLICT, to = listOf(noor), problem = "Add somebody to send it to.") }), dark = false)
        snapshot("composer-conflict-light")
        tap("Keep this one")
        tap("Take the other")
        assertAsked("keepMine", "takeTheirs")

        view = mailView(composer = composer { copy(state = SaveState.GONE) })
        compose.waitForIdle()
        tap("Go on as a new one")
        assertAsked("startAnew")
    }

    @Test
    fun aLetterOnItsWayShowsWhereItWillBe() {
        compose.mainClock.autoAdvance = false
        show(mailView(composer = composer { copy(isLoading = true) }))
        compose.mainClock.advanceTimeBy(800)
        snapshot("composer-loading")
        tap("Send")
        assertAsked()
    }

    @Test
    @Config(qualifiers = "w1280dp-h800dp-mdpi")
    fun aTabletWritesOverTheMailbox() {
        show(mailView(composer = composer { copy(to = listOf(noor), subject = "Keys", text = rich(line("one", LineKind.NUMBER), line("two", LineKind.NUMBER))) }))
        snapshot("composer-tablet")
    }
}
