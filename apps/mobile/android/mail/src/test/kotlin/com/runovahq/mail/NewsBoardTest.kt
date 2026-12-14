package com.runovahq.mail

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.os.Bundle
import androidx.core.app.RemoteInput
import androidx.test.core.app.ApplicationProvider
import com.runovahq.mail.ui.FakeCore
import com.runovahq.mail.ui.at
import com.runovahq.mail.ui.kim
import com.runovahq.mail.ui.sam
import java.io.File
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import uniffi.runova_mail.Action
import uniffi.runova_mail.NewLetter
import uniffi.runova_mail.News
import uniffi.runova_mail.ReplyState

private fun new(thread: String = "a", sender: String = "Noor Haddad", subject: String = "Keys for the house", account: String = "1") =
    NewLetter(account, thread, "m-$thread", sender, "noor@example.org", "NH", 2u, subject, "They are in the box.", at("2026-12-14T09:41"))

private fun news(vararg letters: NewLetter, more: UInt = 0u, isOnlyAccount: Boolean = true, hasAnswer: Boolean = true) =
    News("1", "sam@example.com", isOnlyAccount, hasAnswer, letters.toList(), more, 3u)

/** What the phone shows of new mail, and what its buttons do. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = android.app.Application::class)
class NewsBoardTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val manager = context.getSystemService(NotificationManager::class.java)
    private var isLocked = false
    private val board = NewsBoard(context) { isLocked }
    private val fake = FakeCore()

    private fun all(): List<Notification> = manager.activeNotifications.map { it.notification }

    private fun letters() = all().filter { it.flags and Notification.FLAG_GROUP_SUMMARY == 0 }

    private fun Notification.says(what: String) = extras.getCharSequence(what)?.toString()

    private val Notification.title get() = says(Notification.EXTRA_TITLE)
    private val Notification.text get() = says(Notification.EXTRA_TEXT)

    private fun Notification.button(name: String) = actions.first { it.title == name }

    /** What a button sends, with what somebody [wrote] into it. */
    private fun press(name: String, wrote: String? = null) {
        val button = letters().first().button(name)
        val sent = Intent(shadowOf(button.actionIntent).savedIntent)
        if (wrote != null) {
            val input = button.remoteInputs.single()
            val words = Bundle().apply { putCharSequence(input.resultKey, wrote) }
            RemoteInput.addResultsToIntent(arrayOf(RemoteInput.Builder(input.resultKey).build()), sent, words)
        }
        runBlocking { pressed(sent, board, fake.core) }
    }

    @Test
    fun aLetterSaysWhoWroteAndWhat() {
        board.show(news(new()))

        val one = letters().single()
        assertEquals("Noor Haddad", one.title)
        assertEquals("Keys for the house", one.text)
        assertEquals("Keys for the house\nThey are in the box.", one.says(Notification.EXTRA_BIG_TEXT))
        assertEquals(at("2026-12-14T09:41"), one.`when`)
        assertNull(one.says(Notification.EXTRA_SUB_TEXT))
        assertNotNull(one.getLargeIcon())
        assertEquals(listOf("Reply", "Archive", "Trash", "Mark as read"), one.actions.map { it.title })
        assertTrue(one.actions.all { it.isAuthenticationRequired })
        assertEquals("sam@example.com", manager.getNotificationChannel(one.channelId).name)
        // All a locked phone tells, when its owner hides the rest.
        assertEquals("New mail", one.publicVersion.title)
        assertEquals("sam@example.com", one.publicVersion.text)
        assertEquals(null, one.publicVersion.actions)

        val tap = shadowOf(one.contentIntent).savedIntent
        assertEquals(MainActivity::class.java.name, tap.component?.className)
        assertEquals(Wanted.Conversation("1", "a"), wantedBy(tap, "own"))
    }

    @Test
    fun aServerWhoseClockRunsAheadSendsNoMailFromTheFuture() {
        val before = System.currentTimeMillis()
        board.show(news(new().copy(at = before + 600_000)))
        assertTrue(letters().single().`when` in before..System.currentTimeMillis())
    }

    @Test
    fun aBurstRingsOnceAndCountsWhatItLeavesOut() {
        board.show(news(new("a"), new("b", "Example Power", "Your invoice"), more = 4u, isOnlyAccount = false))

        assertEquals(setOf("Noor Haddad", "Example Power", "4 more conversations"), letters().map { it.title }.toSet())
        val head = all().single { it.flags and Notification.FLAG_GROUP_SUMMARY != 0 }
        assertTrue(letters().all { it.group == head.group && it.groupAlertBehavior == Notification.GROUP_ALERT_SUMMARY })
        assertTrue(letters().all { it.says(Notification.EXTRA_SUB_TEXT) == "sam@example.com" })
        // Another letter in a conversation takes the place of the one before.
        board.show(news(new("a", subject = "Re: Keys for the house"), isOnlyAccount = false))
        assertEquals(1, letters().count { it.title == "Noor Haddad" })
        assertTrue(letters().any { it.text == "Re: Keys for the house" })
    }

    @Test
    fun withoutTheServerThereIsMailAndNoMore() {
        board.show(news(hasAnswer = false))
        assertEquals(listOf("New mail" to "sam@example.com"), letters().map { it.title to it.text })
        assertNull(letters().single().actions)

        // Once it answers, that line has nothing more to say.
        board.show(news(new()))
        assertEquals(listOf("Noor Haddad"), letters().map { it.title })
    }

    @Test
    fun whatWasReadElsewhereShowsNothing() {
        board.show(news())
        assertEquals(0, all().size)
    }

    @Test
    fun aLockedAppTellsNoWordOfIt() {
        isLocked = true
        board.show(news(new(), new("b", "Example Power")))

        val one = all().single()
        assertEquals("New mail" to "sam@example.com", one.title to one.text)
        assertNull(one.actions)
        assertNull(one.getLargeIcon())
    }

    @Test
    fun anAccountThatLeftTakesItsNotificationsAlong() {
        board.show(news(new()))
        board.show(news(new(account = "2"), isOnlyAccount = false).copy(account = "2", email = "kim@example.org"))
        board.tidy(listOf(sam, kim))
        assertEquals(2, letters().size)

        board.tidy(listOf(kim))
        assertEquals(1, letters().size)
        assertEquals(listOf("kim@example.org"), manager.notificationChannels.map { it.name.toString() })

        board.clear()
        assertEquals(0, all().size)
    }

    @Test
    fun theButtonsDoWhatTheySay() {
        for ((name, action) in listOf("Archive" to Action.ARCHIVE, "Trash" to Action.TRASH, "Mark as read" to Action.READ)) {
            board.show(news(new()))
            press(name)
            assertEquals(listOf("actOnNews 1/a $action"), fake.asked)
            assertEquals(0, all().size)
            fake.asked.clear()
        }
    }

    @Test
    fun theOthersStayWhenOneIsDone() {
        board.show(news(new("a"), new("b", "Example Power")))
        val gone = letters().first().title
        press("Archive")
        assertEquals(1, letters().size)
        assertTrue(letters().none { it.title == gone })
        // Their head stays with them.
        assertEquals(2, all().size)
    }

    @Test
    fun aRefusalIsSaidWhereTheLetterWas() {
        board.show(news(new()))
        fake.refuses("actOnNews", "Your mailbox is closed.")
        press("Archive")
        assertEquals("It was not archived" to "Your mailbox is closed.", letters().single().run { title to text })
    }

    @Test
    fun anAnswerIsWrittenInTheNotification() {
        for ((state, says) in listOf(
            ReplyState.SENT to "Sent",
            ReplyState.WAITING to "Your answer goes out when there is a connection",
            ReplyState.DRAFT to "Your answer is in your drafts",
        )) {
            board.show(news(new()))
            fake.answers["replyToNews"] = state
            press("Reply", "Found them")
            assertEquals(listOf("replyToNews 1/a Found them"), fake.asked)
            assertEquals(listOf(says), letters().map { it.title })
            // Android keeps an answered one until the app writes over it. This one leaves by itself.
            assertEquals(if (state == ReplyState.SENT) 4_000L else 0L, letters().single().timeoutAfter)
            fake.asked.clear()
            board.clear()
        }

        board.show(news(new()))
        press("Reply", "   ")
        assertEquals(emptyList<String>(), fake.asked)

        board.show(news(new()))
        fake.refuses("replyToNews", "This server can not send yet.")
        press("Reply", "Found them")
        assertEquals("It was not sent" to "This server can not send yet.", letters().single().run { title to text })
        // What somebody wrote is not lost with it.
        assertTrue(letters().single().says(Notification.EXTRA_BIG_TEXT)!!.contains("Found them"))
    }

    @Test
    fun aPushIsAboutOneAccount() {
        fake.answers["news"] = news(new())
        // As Google gets it from the website, whose own tests keep this file.
        val sent = File("../../../website/api/tests/Runova.Website.Tests/Notifications/mail-push.json").readText()
        val data = JSONObject(sent).getJSONObject("android").getJSONObject("message").getJSONObject("data")
        runBlocking { arrived(data.keys().asSequence().associateWith(data::getString), board, fake.core) }
        assertEquals(listOf("news ${data.getString("account")}"), fake.asked)
        assertEquals("Noor Haddad", letters().single().title)

        fake.asked.clear()
        board.clear()
        runBlocking {
            arrived(mapOf("category" to "deploy", "account" to "tag"), board, fake.core)
            arrived(mapOf("category" to "mail"), board, fake.core)
        }
        assertEquals(emptyList<String>(), fake.asked)

        // Not an account of this phone's any more.
        fake.answers.remove("news")
        runBlocking { arrived(mapOf("category" to "mail", "account" to "gone"), board, fake.core) }
        assertEquals(0, all().size)
    }
}
