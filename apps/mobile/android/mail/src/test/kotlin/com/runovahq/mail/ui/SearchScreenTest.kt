package com.runovahq.mail.ui

import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import org.junit.Test
import org.robolectric.annotation.Config
import uniffi.runova_mail.RowView
import uniffi.runova_mail.SearchView

class SearchScreenTest : ScreenTest() {
    private val field get() = compose.onNodeWithContentDescription("Search your mail")

    private fun found(text: String, rows: List<RowView> = emptyList(), isSearching: Boolean = false, isPhoneOnly: Boolean = false) =
        SearchView(text, rows, false, isSearching, isPhoneOnly)

    @Test
    fun itSearchesWhileSomebodyTypes() {
        show(mailView(search = found("")))
        snapshot("search")
        field.assertIsFocused()

        field.write("keys")
        assertAsked("search keys")
        // The answer to the first letters does not take back what was typed since.
        view = mailView(search = found("ke", rows.take(1), isSearching = true))
        compose.waitForIdle()
        field.assertTextContains("keys")

        tap("Noor Haddad")
        assertAsked("openThread 1/a")
    }

    @Test
    fun whatItUnderstandsIsATapAway() {
        show(mailView(search = found("")))
        field.write("invoice")
        tap("Has files")
        tap("From")
        assertAsked("search invoice", "search invoice has:attachment ", "search invoice has:attachment from:")
        compose.onNodeWithText("Has files").assertDoesNotExist()
        field.write("power")
        assertAsked("search invoice has:attachment from:power")
    }

    @Test
    fun itSaysWhatIsStillLookedFor() {
        show(mailView(search = found("e", rows.take(2), isSearching = true)), dark = false)
        snapshot("search-found-light")
        view = mailView(search = found("e", rows.take(2), isPhoneOnly = true))
        compose.waitForIdle()
        compose.onNodeWithText("Your mail server could not be asked. This is what is on your phone.").assertExists()
    }

    @Test
    fun nothingFoundSaysSo() {
        show(mailView(search = found("zebra")))
        snapshot("search-nothing")
        compose.onNodeWithText("Nothing found").assertExists()
        press("Clear")
        assertAsked("search ")
    }

    @Test
    fun itIsLeftAgain() {
        show(mailView(search = found("keys", rows.take(1))))
        press("Back")
        goBack()
        assertAsked("closeSearch", "closeSearch")
    }

    @Test
    fun whatWasSearchedIsThereAfterALetter() {
        val search = found("keys", rows.take(1))
        show(mailView(search = search, reader = reader()))
        view = mailView(search = search)
        compose.waitForIdle()
        field.assertTextContains("keys")
    }

    @Test
    @Config(qualifiers = "w1280dp-h800dp-mdpi")
    fun aTabletSearchesBesideTheLetter() {
        show(mailView(search = found("keys", rows.take(2)), reader = reader()))
        snapshot("search-tablet")
        field.assertTextContains("keys")
        compose.onNodeWithText("Reply").assertExists()
    }
}
