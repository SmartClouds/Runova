package com.runovahq.mail.ui

import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config
import uniffi.runova_mail.DeliveryView
import uniffi.runova_mail.FileOnPhone
import uniffi.runova_mail.Going
import uniffi.runova_mail.Paper

class ReaderScreenTest : ScreenTest() {
    private val lent = FileOnPhone("/data/House rules.pdf", "House rules.pdf", "application/pdf")

    @Test
    fun aConversationOpensAtItsNewestLetter() {
        fake.answers["letter"] = letter { copy(files = listOf(pdf, picture)) }
        show(mailView(reader = reader()))
        snapshot("reader")

        compose.onNodeWithText("Hi Sam, the keys are in the box next to the door.").assertExists()
        compose.onNodeWithText("Hello Noor, where do we find the keys?").assertExists()
        press("Archive")
        press("Older conversation")
        compose.onNodeWithContentDescription("Newer conversation").assertIsNotEnabled()
        assertAsked("act ARCHIVE [1/a] null null", "openThread 1/b")
        press("Back")
        goBack()
        assertAsked("closeThread", "closeThread")
    }

    @Test
    fun itIsDrawnInTheColorsOfTheApp() {
        val papers = mutableListOf<Paper>()
        fake.answers["letter"] = { given: List<Any?> ->
            papers += given[2] as Paper
            letter()
        }
        show(mailView(reader = reader()), dark = false)
        snapshot("reader-light")

        assertFalse(papers.single().isDark)
        assertTrue(papers.single().ink, papers.single().ink.matches(Regex("#[0-9a-f]{6}")))
    }

    @Test
    fun aFoldedLetterOpensWithATap() {
        fake.answers["letter"] = { given: List<Any?> -> letter(given[1] as String) { copy(document = "The text of ${given[1]}") } }
        show(mailView(reader = reader()))
        compose.onNodeWithText("The text of m1").assertDoesNotExist()

        tap("Hello Noor, where do we find the keys?")
        compose.onNodeWithText("The text of m1").assertExists()
        tap("Noor Haddad")
        compose.waitForIdle()
        compose.onNodeWithText("The text of m2").assertDoesNotExist()
    }

    @Test
    fun theButtonsAnswerTheNewestLetter() {
        show(mailView(reader = reader()))
        tap("Reply")
        tap("All")
        tap("Forward")
        assertAsked("answer 1 m2 REPLY", "answer 1 m2 REPLY_ALL", "answer 1 m2 FORWARD")
    }

    @Test
    fun picturesAreShownOnDemand() {
        fake.answers["letter"] = { given: List<Any?> -> letter { copy(hasHiddenPictures = given[3] == false) } }
        show(mailView(reader = reader()))
        snapshot("reader-pictures")
        assertFalse(page!!.mayLoad)

        tap("Show them")
        compose.waitForIdle()

        assertTrue(page!!.mayLoad)
        compose.onNodeWithText("Show them").assertDoesNotExist()
        assertAsked()
    }

    @Test
    fun picturesOfSomebodyAreAlwaysShownOnDemand() {
        fake.answers["letter"] = { given: List<Any?> -> letter { copy(hasHiddenPictures = given[3] == false) } }
        show(mailView(reader = reader()))
        tap("Always from Noor Haddad")
        assertAsked("setPicturesFrom noor@example.org true")
        assertTrue(page!!.mayLoad)
    }

    @Test
    fun aLetterThatMayBeATrickShowsWhereItsLinksLead() {
        fake.answers["letter"] = letter { copy(warning = "This may not be from Noor Haddad.", hasHiddenPictures = true) }
        show(mailView(reader = reader()))
        compose.onNodeWithText("Always from Noor Haddad").assertDoesNotExist()

        compose.runOnUiThread { page!!.onLink("https://example.net/login") }
        compose.waitForIdle()
        snapshot("reader-warning-link")
        assertAsked()
        tap("Open it")
        assertAsked("link https://example.net/login")
    }

    @Test
    fun linksOpenWhereTheyBelong() {
        show(mailView(reader = reader()))
        compose.runOnUiThread { page!!.onLink("https://example.org/map") }
        compose.runOnUiThread { page!!.onLink("mailto:lee@example.org?subject=Hi") }
        assertAsked("link https://example.org/map", "writeToLink mailto:lee@example.org?subject=Hi")

        compose.runOnUiThread { page!!.onHold("https://example.org/map") }
        compose.waitForIdle()
        tap("Copy the address")
        assertAsked("copy https://example.org/map")
    }

    @Test
    fun filesAreOpenedSavedAndShared() {
        fake.answers["letter"] = letter { copy(files = listOf(pdf, picture)) }
        fake.answers["file"] = lent
        show(mailView(reader = reader()))

        tap("House rules.pdf")
        assertAsked("file 1 m2 0", "open House rules.pdf")
        compose.onNodeWithText("House rules.pdf").performTouchInput { longClick() }
        compose.waitForIdle()
        snapshot("reader-file")
        tap("Save on this phone")
        press("More for House rules.pdf")
        tap("Share")
        assertAsked("file 1 m2 0", "save House rules.pdf", "file 1 m2 0", "share House rules.pdf")

        fake.refuses("file", "There is no connection to your mail server.")
        tap("The door, seen from the street.jpg")
        compose.onNodeWithText("There is no connection to your mail server.").assertExists()
    }

    @Test
    fun whoItWentToIsATapAway() {
        fake.answers["letter"] = letter { copy(cc = listOf(uniffi.runova_mail.PersonView("kim@example.com", "kim@example.com", "K", 1u, false))) }
        show(mailView(reader = reader()))
        tap("Details")
        compose.waitForIdle()
        snapshot("reader-details")

        tap("Lee <lee@example.org>")
        compose.waitForIdle()
        snapshot("reader-person")
        tap("Write to them")
        assertAsked("write [Lee:lee@example.org]  ")
    }

    @Test
    fun somebodyIsBlockedAfterAQuestion() {
        show(mailView(reader = reader()), dark = false)
        tap("Details")
        tap("Noor Haddad <noor@example.org>")
        tap("Block")
        compose.waitForIdle()
        snapshot("reader-block-light")
        assertAsked()
        tap("Block")
        assertAsked("saveSender 1 noor@example.org false")
    }

    @Test
    fun oneLetterAloneIsThrownAway() {
        fake.answers["original"] = FileOnPhone("/data/a.eml", "Keys.eml", "message/rfc822")
        show(mailView(reader = reader()))
        press("More for this message")
        snapshot("reader-letter-menu")
        tap("Move to the trash")
        assertAsked("actOnLetter 1 m2 TRASH")
        press("More for this message")
        tap("Save as a file")
        assertAsked("original 1 m2", "save Keys.eml")
    }

    @Test
    fun theConversationIsMovedAndLabelled() {
        show(mailView(reader = reader()))
        press("More")
        snapshot("reader-more")
        tap("Move to a folder")
        tap("House")
        assertAsked("act MOVE [1/a] f7 null")
    }

    @Test
    fun whatIsInSpamComesBack() {
        val spam = AWAY.copy(restore = false, notSpam = true, mark = false)
        show(mailView(mailbox = mailbox(place = "spam", can = spam), reader = reader(can = spam)))
        press("Not spam")
        assertAsked("act NOT_SPAM [1/a] null null")
    }

    @Test
    fun whatDidNotArriveIsSaid() {
        val sent = card("m3", me, "See you then.", "2026-12-14T10:00", opens = true, going = Going.FAILED) {
            copy(problem = "The sending service refused it.")
        }
        fake.answers["letter"] = letter("m3") { copy(failures = listOf(DeliveryView("noor@example.org", "The mailbox is full."))) }
        show(mailView(reader = reader(listOf(sent))))
        snapshot("reader-failed")
        compose.onNodeWithText("It was not sent. The sending service refused it.").assertExists()
        compose.onNodeWithText("noor@example.org: The mailbox is full.").assertExists()
    }

    @Test
    fun aLetterThatWaitsForItsTimeIsCalledBack() {
        val later = card("m4", me, "Happy new year!", "2026-12-14T10:00", opens = true, going = Going.SCHEDULED) {
            copy(sendAt = at("2027-01-01T08:00"))
        }
        show(mailView(reader = reader(listOf(later))))
        compose.onNodeWithText("Goes out Fri, Jan 1, 2027, 08:00.").assertExists()
        tap("Do not send")
        assertAsked("cancelSending 1 m4")
    }

    @Test
    fun aDraftInItIsWrittenOn() {
        val draft = card("m5", me, "I was thinking", "2026-12-14T10:00", going = Going.DRAFT)
        show(mailView(reader = reader(reader().letters + draft)))
        tap("I was thinking")
        assertAsked("editDraft 1 m5")
    }

    @Test
    fun aLetterThatCouldNotBeFetchedIsTriedAgain() {
        fake.refuses("letter", "There is no connection to your mail server.")
        show(mailView(reader = reader()))
        snapshot("reader-no-letter")
        assertNull(page)

        fake.answers["letter"] = letter()
        tap("Try again")
        compose.waitForIdle()
        assertEquals(letter().document, page!!.document)
    }

    @Test
    fun aLetterOnItsWayShowsWhereItWillBe() {
        fake.silent += "letter"
        compose.mainClock.autoAdvance = false
        show(mailView(reader = reader()))
        compose.mainClock.advanceTimeBy(700)
        snapshot("reader-loading")
    }

    @Test
    fun aConversationThatIsGoneSaysSo() {
        show(mailView(reader = reader(emptyList()) { copy(problem = "It is not there any more.", answers = null) }))
        snapshot("reader-gone")
        compose.onNodeWithText("It is not there any more.").assertExists()
        compose.onNodeWithText("Reply").assertDoesNotExist()
    }

    @Test
    fun whatIsElsewhereIsShownOnDemand() {
        show(mailView(reader = reader { copy(elsewhere = 2u) }))
        tap("2 more are elsewhere")
        tap("Trips")
        assertAsked("showElsewhere", "closeThread", "openPlace label:l1")
    }

    @Test
    fun theNextConversationStartsAnew() {
        fake.answers["letter"] = { given: List<Any?> -> letter(given[1] as String) { copy(document = "The text of ${given[1]}") } }
        show(mailView(reader = reader()))
        tap("Noor Haddad")
        val next = reader(listOf(card("m8", lee, "Tickets", "2026-12-14T08:00", opens = true))) { copy(thread = "b", subject = "Tickets") }
        view = mailView(reader = next)
        compose.waitForIdle()
        compose.onNodeWithText("The text of m8").assertExists()
    }

    @Test
    @Config(qualifiers = "w320dp-h568dp-xhdpi")
    fun aSmallPhoneHasRoomForIt() {
        fake.answers["letter"] = letter { copy(files = listOf(pdf, picture), hasHiddenPictures = true) }
        show(mailView(reader = reader()))
        snapshot("reader-small")
        compose.onNodeWithText("House rules.pdf").performScrollTo()
    }
}
