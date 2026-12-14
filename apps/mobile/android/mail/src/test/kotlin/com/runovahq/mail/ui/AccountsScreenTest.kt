package com.runovahq.mail.ui

import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.annotation.Config
import uniffi.runova_mail.MailView

class AccountsScreenTest : ScreenTest() {
    private val asked = mutableListOf<String>()
    private val intents = MailIntents(
        startSignIn = { asked += "add" },
        signInAgain = { asked += "again $it" },
        switchAccount = { asked += "switch $it" },
        signOut = { asked += "out $it" },
        lock = LockIntents(unlock = { asked += "unlock" }, turn = { asked += "lock $it" }),
    )

    @Test
    fun anAccountIsSwitchedToOrSignedInToAgain() {
        show(MailView(listOf(sam, kim.copy(isSignedOut = true)), null), intents)
        snapshot("accounts")

        compose.onNodeWithText("Sam Reed").assertIsSelected().performClick()
        compose.onNodeWithText("Kim Vos").performClick()
        compose.onNodeWithContentDescription("Add an account").performClick()

        assertEquals(listOf("switch 1", "again 2", "add"), asked)
    }

    @Test
    fun signingOutAsksFirst() {
        show(MailView(listOf(sam, kim), null), intents, dark = false)

        compose.onNodeWithContentDescription("Sign out of kim@example.com").performClick()
        snapshot("accounts-sign-out-light")
        compose.onNodeWithText("Cancel").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Cancel").assertDoesNotExist()
        assertEquals(emptyList<String>(), asked)

        compose.onNodeWithContentDescription("Sign out of kim@example.com").performClick()
        compose.onNodeWithText("Sign out").performClick()
        assertEquals(listOf("out 2"), asked)
    }

    @Test
    fun theLockIsTurnedOnHere() {
        show(MailView(listOf(sam), null), intents, LockState(problem = "Set a screen lock on this phone first."))

        compose.onNodeWithContentDescription("App lock").performClick()

        assertEquals(listOf("lock true"), asked)
        compose.onNodeWithText("Set a screen lock on this phone first.").assertExists()
    }

    @Test
    fun nothingBehindTheLockIsDrawn() {
        show(MailView(listOf(sam), null), intents, LockState(isOn = true, isLocked = true))
        compose.waitForIdle()
        snapshot("locked")

        compose.onNodeWithText("Sam Reed").assertDoesNotExist()
        compose.onNodeWithText("Unlock").performClick()
        assertEquals(listOf("unlock", "unlock"), asked)
    }

    @Test
    @Config(qualifiers = "w1024dp-h768dp-xhdpi")
    fun aTabletKeepsItsLinesShort() {
        show(MailView(listOf(sam, kim), null), intents)
        snapshot("accounts-tablet")
    }
}
