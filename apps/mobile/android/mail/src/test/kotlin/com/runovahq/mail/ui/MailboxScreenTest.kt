package com.runovahq.mail.ui

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasStateDescription
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.swipeRight
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.annotation.Config
import uniffi.runova_mail.Going
import uniffi.runova_mail.NoticeView

class MailboxScreenTest : ScreenTest() {
    @Test
    fun theInboxShowsWhatIsThere() {
        show(mailView())
        snapshot("inbox")

        compose.onNodeWithText("Noor Haddad").assert(hasStateDescription("Unread"))
        for (title in listOf("TODAY", "YESTERDAY", "THIS WEEK", "NOVEMBER")) compose.onNodeWithText(title).assertExists()
        tap("Saturday")
        assertAsked("openThread 1/c")
    }

    @Test
    fun theInboxInTheLight() {
        show(mailView(), dark = false)
        snapshot("inbox-light")
    }

    @Test
    fun aSwipeArchivesOrThrowsAway() {
        show(mailView())

        compose.onNodeWithText("Noor Haddad").performTouchInput { swipeRight() }
        assertAsked("act ARCHIVE [1/a] null null")
        compose.onNodeWithText("Example Power").performTouchInput { swipeLeft() }
        assertAsked("act TRASH [1/b] null null")
        compose.onNodeWithText("Example Power").performTouchInput { swipeRight(endX = left + 120f) }
        assertAsked()
    }

    @Test
    fun aSwipeInTheTrashPutsBack() {
        show(mailView(mailbox = mailbox(place = "trash", can = AWAY)))
        snapshot("trash")

        compose.onNodeWithText("Noor Haddad").performTouchInput { swipeRight() }
        assertAsked("act RESTORE [1/a] null null")
    }

    @Test
    fun theSwipeShowsWhatItDoes() {
        show(mailView())
        compose.onNodeWithText("Noor Haddad").performTouchInput {
            down(centerLeft)
            repeat(10) { moveBy(androidx.compose.ui.geometry.Offset(width / 20f, 0f)) }
        }
        snapshot("inbox-swipe")
    }

    @Test
    fun severalAreSelectedAndMoved() {
        show(mailView())
        compose.onNodeWithText("Noor Haddad").performTouchInput { longClick() }
        tap("Example Power")
        compose.onNodeWithText("Example Power").assertIsSelected()
        snapshot("inbox-selected")
        compose.onNodeWithText("2 selected").assertExists()

        press("More")
        snapshot("inbox-more")
        tap("Move to a folder")
        snapshot("inbox-move")
        tap("Garden")

        assertAsked("act MOVE [1/a,1/b] f8 null")
        compose.onNodeWithText("2 selected").assertDoesNotExist()
    }

    @Test
    fun goingBackStopsSelecting() {
        show(mailView())
        press("Select Noor Haddad")
        compose.onNodeWithText("1 selected").assertExists()

        goBack()

        compose.onNodeWithText("1 selected").assertDoesNotExist()
        assertAsked()
    }

    @Test
    fun labelsArePutOnAllThatAreSelected() {
        show(mailView(), dark = false)
        press("Select Noor Haddad")
        press("More")
        tap("Labels")
        snapshot("inbox-labels-light")

        tap("Invoices")
        tap("Trips")

        assertAsked("act LABEL [1/a] null l2", "act UNLABEL [1/a] null l1")
    }

    @Test
    fun aNewFolderIsMadeWhereItIsNeeded() {
        show(mailView())
        press("Select Noor Haddad")
        press("More")
        tap("Move to a folder")
        tap("New folder")
        fake.refuses("addFolder", "Check the name.", "validation-failed", mapOf("name" to "There is a folder Trips already."))
        compose.onNodeWithContentDescription("Folder name").write("Trips")
        tap("Make it")
        compose.waitForIdle()
        compose.onNodeWithText("There is a folder Trips already.").assertExists()
        snapshot("folder-form")

        fake.answers.remove("addFolder")
        tap("Make it")
        compose.waitForIdle()

        compose.onNodeWithContentDescription("Folder name").assertDoesNotExist()
        assertAsked("addFolder 1 Trips null", "addFolder 1 Trips null")
    }

    @Test
    fun aStarIsOneTap() {
        show(mailView())

        compose.onAllNodesWithContentDescription("Star").onFirst().performTouchInput { down(center); up() }
        press("Remove the star")

        assertAsked("act STAR [1/a] null null", "act UNSTAR [1/c] null null")
    }

    @Test
    fun pullingAsksForNewMail() {
        show(mailView())

        compose.onNode(hasScrollToIndexAction()).performTouchInput { swipeDown(startY = top + 10f) }
        assertAsked("refresh")

        view = mailView(mailbox = mailbox { copy(isRefreshing = true) })
        compose.mainClock.autoAdvance = false
        compose.mainClock.advanceTimeBy(500)
        compose.mainClock.autoAdvance = true
    }

    @Test
    fun onlyUnreadMailIsShownOnDemand() {
        show(mailView())
        press("Show unread mail only")
        assertAsked("showUnreadOnly true")

        view = mailView(mailbox = mailbox(emptyList()) { copy(isUnreadOnly = true) })
        snapshot("inbox-all-read")
        press("Show all mail")
        assertAsked("showUnreadOnly false")
    }

    @Test
    fun anEmptyInboxSaysSo() {
        show(mailView(mailbox = mailbox(emptyList())), dark = false)
        snapshot("inbox-empty-light")
        compose.onNodeWithText("Your inbox is empty").assertExists()
    }

    @Test
    fun theFirstTimeShowsWhereMailWillBe() {
        compose.mainClock.autoAdvance = false
        show(mailView(mailbox = mailbox(emptyList()) { copy(isLoading = true) }))
        compose.mainClock.advanceTimeBy(600)
        snapshot("inbox-loading")
        compose.onNodeWithText("Your inbox is empty").assertDoesNotExist()
    }

    @Test
    fun whatKeepsMailAwayIsSaid() {
        show(mailView(mailbox = mailbox { copy(isOffline = true) }))
        snapshot("inbox-offline")
        compose.onNodeWithText("No connection to your mail server. This is what is on your phone.").assertExists()

        view = mailView(listOf(sam.copy(isSignedOut = true)), mailbox = mailbox { copy(isOffline = true) })
        compose.waitForIdle()
        compose.onNodeWithText("No connection to your mail server. This is what is on your phone.").assertDoesNotExist()
        tap("Sign in")
        assertAsked("signInAgain 1")
    }

    @Test
    fun theTrashIsEmptiedAfterAQuestion() {
        show(mailView(mailbox = mailbox(place = "trash", can = AWAY)))
        tap("Empty")
        snapshot("trash-empty-question")
        tap("Delete it all")
        assertAsked("emptyFolder 1 trash")
    }

    @Test
    fun aDraftIsWrittenOn() {
        val drafts = listOf(
            row("d1", "To Noor", "The garden", "I was thinking that we", "2026-12-14T07:00", going = Going.DRAFT, draft = "m9"),
            row("d2", "To Lee", "Tickets", "Here they are.", "2026-12-13T07:00", going = Going.SCHEDULED),
            row("d3", "To Kim", "Photos", "From last week.", "2026-12-12T07:00", going = Going.FAILED),
        )
        show(mailView(mailbox = mailbox(drafts, "drafts")))
        snapshot("drafts")

        tap("The garden")
        assertAsked("editDraft 1 m9")
    }

    @Test
    fun aListWithMoreAsksForItBeforeItsEnd() {
        val many = (1..60).map { row("t$it", "Person $it", "Subject $it", "Text", "2026-12-14T08:00") }
        show(mailView(mailbox = mailbox(many) { copy(hasMore = true) }))
        var times = 0
        fake.answers["loadMore"] = { _: List<Any?> -> times += 1 }

        compose.onNode(hasScrollToIndexAction()).performScrollToIndex(20)
        compose.waitForIdle()
        assertEquals(0, times)
        compose.onNode(hasScrollToIndexAction()).performScrollToIndex(55)
        compose.waitForIdle()
        assertEquals(1, times)
    }

    @Test
    fun theListIsWhereItWasAfterALetter() {
        val many = (1..60).map { row("t$it", "Person $it", "Subject $it", "Text", "2026-12-14T08:00") }
        val box = mailbox(many)
        show(mailView(mailbox = box))
        compose.onNode(hasScrollToIndexAction()).performScrollToIndex(30)

        view = mailView(mailbox = box, reader = reader())
        compose.waitForIdle()
        compose.onNodeWithText("Subject 30").assertDoesNotExist()
        view = mailView(mailbox = box)
        compose.waitForIdle()
        compose.onNodeWithText("Subject 30").assertExists()

        view = mailView(mailbox = mailbox(many, "archive"))
        compose.waitForIdle()
        compose.onNodeWithText("Subject 1").assertExists()
    }

    @Test
    fun whatWasDoneCanBeTakenBack() {
        compose.mainClock.autoAdvance = false
        show(mailView(notice = NoticeView(4u, "Moved to the trash.", true, false, 7u)))
        compose.mainClock.advanceTimeBy(1_500)
        snapshot("notice-undo")
        tap("Undo")
        tap("Hide")
        compose.mainClock.advanceTimeBy(500)
        assertAsked("undo", "dismissNotice 4")
    }

    @Test
    fun aNoticeGoesWhenItsTimeIsUp() {
        compose.mainClock.autoAdvance = false
        show(mailView(notice = NoticeView(4u, "Moved to the trash.", true, false, 7u)))
        compose.mainClock.advanceTimeBy(6_000)
        assertAsked()
        compose.mainClock.advanceTimeBy(2_000)
        assertAsked("dismissNotice 4")
    }

    @Test
    fun aProblemIsSaidInTheLight() {
        show(mailView(notice = NoticeView(5u, "That did not reach your mail server. It is tried again.", false, true, 7u)), dark = false)
        snapshot("notice-problem-light")
        compose.onNode(SemanticsMatcher.keyIsDefined(SemanticsProperties.LiveRegion)).assertExists()
    }

    @Test
    fun theMenuLeadsToEveryPlace() {
        show(mailView())
        press("Menu")
        snapshot("menu")
        compose.onNodeWithText("Noor Haddad").assertDoesNotExist()
        tap("Garden")
        assertAsked("openPlace folder:f8")
        compose.waitForIdle()
        compose.onNodeWithText("Noor Haddad").assertExists()

        press("Menu")
        tap("Trips")
        assertAsked("openPlace label:l1")
    }

    @Test
    fun theMenuSwitchesAccounts() {
        show(mailView(), dark = false)
        press("Menu")
        tap("Sam Reed")
        compose.waitForIdle()
        snapshot("menu-accounts-light")
        tap("Kim Vos")
        assertAsked("switchAccount 2")
    }

    @Test
    fun goingBackLeadsToTheInboxFirst() {
        show(mailView(mailbox = mailbox(place = "archive")))
        goBack()
        assertAsked("openPlace inbox")
    }

    @Test
    fun writingAndSearchingStartHere() {
        show(mailView())
        press("Write")
        press("Search")
        assertAsked("write []  ", "search ")
    }

    @Test
    @Config(qualifiers = "w1280dp-h800dp-mdpi")
    fun aTabletHasEverythingBesideEachOther() {
        fake.answers["letter"] = letter { copy(files = listOf(pdf, picture)) }
        show(mailView(reader = reader()))
        snapshot("tablet")
        compose.onNodeWithText("Garden").assertExists()
        compose.onNodeWithText("Example Power").assertExists()
        compose.onNodeWithContentDescription("Menu").assertDoesNotExist()

        view = mailView()
        compose.waitForIdle()
        compose.onNodeWithText("Nothing open").assertExists()
    }

    @Test
    @Config(qualifiers = "w844dp-h390dp-land-xxhdpi")
    fun aTurnedPhoneHasTheListBesideTheLetter() {
        fake.answers["letter"] = letter()
        show(mailView(reader = reader()), dark = false)
        snapshot("turned-light")
        compose.onNodeWithContentDescription("Menu").assertExists()
        compose.onNodeWithText("Example Power").assertExists()
    }
}
