package com.runovahq.mail.ui

import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.onNodeWithText
import org.junit.Test
import org.robolectric.annotation.Config

class AccountsScreenTest : ScreenTest() {
    private fun open(dark: Boolean = true, isSignedOut: Boolean = false) {
        show(mailView(listOf(sam, kim.copy(isSignedOut = isSignedOut))), dark = dark)
        press("Accounts")
    }

    @Test
    fun anAccountIsSwitchedToOrSignedInToAgain() {
        open(isSignedOut = true)
        snapshot("accounts")

        compose.onNodeWithText("Sam Reed").assertIsSelected()
        tap("Sam Reed")
        tap("Kim Vos")
        press("Add an account")

        assertAsked("switchAccount 1", "signInAgain 2", "startSignIn")
    }

    @Test
    fun signingOutAsksFirst() {
        open(dark = false)

        press("Sign out of kim@example.com")
        snapshot("accounts-sign-out-light")
        tap("Cancel")
        compose.waitForIdle()
        compose.onNodeWithText("Cancel").assertDoesNotExist()
        assertAsked()

        press("Sign out of kim@example.com")
        tap("Sign out")
        assertAsked("signOut 2")
    }

    @Test
    fun theLockIsTurnedOnInTheSettings() {
        show(mailView(listOf(sam)), LockState(problem = "Set a screen lock on this phone first."))
        press("Menu")
        tap("Settings")

        press("App lock")

        assertAsked("lock true")
        compose.onNodeWithText("Set a screen lock on this phone first.").assertExists()
    }

    @Test
    fun nothingBehindTheLockIsDrawn() {
        show(mailView(), LockState(isOn = true, isLocked = true))
        snapshot("locked")

        compose.onNodeWithText("Noor Haddad").assertDoesNotExist()
        tap("Unlock")
        assertAsked("unlock", "unlock")
    }

    @Test
    @Config(qualifiers = "w1024dp-h768dp-xhdpi")
    fun aTabletKeepsItsLinesShort() {
        show(mailView())
        press("Accounts")
        snapshot("accounts-tablet")
    }
}
