package com.runovahq.mail.ui

import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextReplacement
import org.junit.Assert.assertEquals
import org.junit.Test
import uniffi.runova_mail.MailView
import uniffi.runova_mail.PreferencesView
import uniffi.runova_mail.Profile
import uniffi.runova_mail.PushState
import uniffi.runova_mail.Rule
import uniffi.runova_mail.Sender
import uniffi.runova_mail.SignedIn
import uniffi.runova_mail.TwoFactorKey

class SettingsScreenTest : ScreenTest() {
    private val profile = Profile("sam@example.com", "Sam Reed", false, 4_200_000_000, 10_000_000_000)

    private val devices = listOf(
        SignedIn("s2", "web", "Firefox on Windows", 0, at("2026-12-13T21:00"), false),
        SignedIn("s1", "android", "Pixel 10 Pro", 0, at("2026-12-14T10:29"), true),
    )

    private val invoice = Rule("r1", "Invoices", "power", null, "invoice", true, "f7", "l2", markRead = true, star = false)

    private fun open(page: String? = null, start: MailView = mailView(), lock: LockState = LockState(), dark: Boolean = true) {
        show(start, lock, dark)
        press("Menu")
        tap("Settings")
        compose.waitForIdle()
        page?.let { press(it, isText = true) }
        compose.waitForIdle()
    }

    private fun press(text: String, isText: Boolean) {
        if (isText) compose.onNodeWithText(text).performScrollTo()
        tap(text)
        compose.waitForIdle()
    }

    private fun field(name: String) = compose.onNodeWithContentDescription(name)

    @Test
    fun itShowsWhatCanBeSet() {
        open()
        snapshot("settings")
        compose.onNodeWithText("Runova Mail 4.9.0").assertExists()
        press("App lock")
        assertAsked("lock true")

        tap("Sam Reed")
        compose.waitForIdle()
        compose.onNodeWithText("Kim Vos").assertExists()
        goBack()
        compose.onNodeWithText("Addresses and signatures").assertExists()
        goBack()
        compose.onNodeWithText("Your invoice for November").assertExists()
    }

    @Test
    fun aLockThatCanNotBeTurnedOnSaysWhy() {
        open(lock = LockState(problem = "Set up a screen lock in the phone's settings first."), dark = false)
        snapshot("settings-light")
        compose.onNodeWithText("Set up a screen lock in the phone's settings first.").assertExists()
    }

    @Test
    fun readingIsSetForEveryAccount() {
        open("Reading and sending", mailView(preferences = PreferencesView(10u, false, listOf("noor@example.org"))))
        compose.onNodeWithText("10 seconds").assertIsSelected()
        tap("30 seconds")
        press("Always load pictures")
        press("Ask again for noor@example.org")
        assertAsked("setUndoSeconds 30", "setLoadsPictures true", "setPicturesFrom noor@example.org false")
    }

    @Test
    fun notificationsAreTurnedOnInTheBrowser() {
        fake.answers["pushLink"] = "https://runovahq.com/account/authorize"
        open("Notifications")
        snapshot("settings-notifications-off")

        phone.allows = false
        tap("Turn on")
        assertAsked("askToNotify")
        compose.onNodeWithText("This phone does not let Runova Mail notify you.").assertExists()
        tap("Phone settings")
        assertAsked("notificationSettings")

        phone.allows = true
        tap("Turn on")
        assertAsked("askToNotify", "pushLink", "link https://runovahq.com/account/authorize")

        fake.refuses("pushLink", "Not now.")
        tap("Turn on")
        compose.onNodeWithText("Not now.").assertExists()
        asked.clear()

        view = mailView(push = push(isBusy = true))
        compose.onNodeWithText("One moment…").assertIsNotEnabled()
    }

    @Test
    fun eachAccountSaysWhetherItIsTold() {
        val half = push(true, listOf(PushState.ON, PushState.NOT_CONNECTED))
        open("Notifications", mailView(push = half))
        snapshot("settings-notifications-on")
        compose.onNodeWithText("sam@runova.example").assertExists()
        compose.onNodeWithText("You are told of new mail").assertExists()
        compose.onNodeWithText("Its server is not connected to Runova yet. An admin does that in the server's settings.").assertExists()

        view = mailView(push = push(true, listOf(PushState.WAITING, PushState.FAILED), problem = "Runova could not be reached.", hasToken = false))
        compose.onNodeWithText("Setting it up").assertExists()
        compose.onNodeWithText("That is too many phones.").assertExists()
        compose.onNodeWithText("Runova could not be reached.").assertExists()
        snapshot("settings-notifications-trouble")

        press("Sound and looks", isText = true)
        assertAsked("notificationSettings")
        press("Notifications")
        assertAsked("stopPush")
    }

    @Test
    fun aPhoneThatCanNotBeWokenSaysSo() {
        phone.canBeWoken = false
        open("Notifications")
        compose.onNodeWithText("Turn on").assertDoesNotExist()
        compose.onNodeWithText("This copy of the app was made without Google's notification service, so it can not be woken for new mail.").assertExists()
    }

    @Test
    fun aNameIsChanged() {
        fake.answers["profile"] = profile
        open("Name and space")
        snapshot("settings-profile")
        compose.onNodeWithText("4.2 GB of 10 GB used").assertExists()
        compose.onNodeWithText("Save").assertIsNotEnabled()

        val name = field("Others see it next to your address")
        name.performTextReplacement("Sam R.")
        tap("Save")
        assertAsked("setName 1 Sam R.")
        fake.refuses("setName", "That name is too long.")
        tap("Save")
        compose.onNodeWithText("That name is too long.").assertExists()
    }

    @Test
    fun whatTheServerDoesNotSayIsAskedAgain() {
        fake.refuses("profile", "There is no connection to your mail server.")
        open("Name and space")
        snapshot("settings-no-answer")
        fake.answers["profile"] = profile
        tap("Try again")
        compose.onNodeWithText("4.2 GB of 10 GB used").assertExists()
    }

    private fun openSecurity(hasTwoFactor: Boolean = false, dark: Boolean = true) {
        fake.answers["profile"] = profile.copy(hasTwoFactor = hasTwoFactor)
        fake.answers["signIns"] = devices
        open("Password and devices", dark = dark)
    }

    @Test
    fun aPasswordIsChanged() {
        openSecurity()
        snapshot("settings-security")
        tap("Change the password")
        compose.waitForIdle()
        field("The one you have").write("old password")
        field("The new one, 12 characters or more").write("short")
        compose.onNodeWithText("Change it").assertIsNotEnabled()
        field("The new one, 12 characters or more").performTextReplacement("a longer password")

        fake.refuses("changePassword", "This is not your password.", "validation-failed")
        tap("Change it")
        compose.waitForIdle()
        snapshot("settings-password")
        compose.onNodeWithText("This is not your password.").assertExists()

        fake.answers.remove("changePassword")
        tap("Change it")
        assertAsked(
            "changePassword 1 old password a longer password",
            "changePassword 1 old password a longer password",
        )
        compose.onNodeWithText("It is changed. Your other devices are signed out.").assertExists()
    }

    @Test
    fun twoFactorIsTurnedOnAfterTheyProveWhoTheyAre() {
        openSecurity()
        fake.refuses("startTwoFactor", "Your password is needed again.", "step-up-required")
        tap("Turn it on")
        compose.waitForIdle()
        snapshot("settings-proof")
        compose.onNodeWithText("Code from your authenticator app").assertDoesNotExist()

        fake.answers["startTwoFactor"] = TwoFactorKey("JBSW Y3DP EHPK 3PXP", "otpauth://totp/Runova%20Mail:sam?secret=JBSWY3DPEHPK3PXP")
        field("Password").write("my password")
        tap("Go on")
        assertAsked("startTwoFactor 1", "stepUp 1 my password ", "startTwoFactor 1")
        snapshot("settings-two-factor-key")
        press("Copy the key")
        tap("Open the app")
        assertAsked("copy secret JBSW Y3DP EHPK 3PXP", "link otpauth://totp/Runova%20Mail:sam?secret=JBSWY3DPEHPK3PXP")

        fake.answers["confirmTwoFactor"] = listOf("AAAA-BBBB", "CCCC-DDDD")
        field("Code").write("123 456")
        tap("Turn on")
        compose.waitForIdle()
        snapshot("settings-recovery-codes")
        // Going back does not throw away what is shown only once.
        goBack()
        press("Copy the recovery codes")
        assertAsked("confirmTwoFactor 1 123 456", "copy secret AAAA-BBBB\nCCCC-DDDD")
        tap("I have saved them")
        compose.onNodeWithText("I have saved them").assertDoesNotExist()
    }

    @Test
    fun twoFactorIsTurnedOff() {
        openSecurity(hasTwoFactor = true, dark = false)
        snapshot("settings-security-light")
        tap("Turn it off")
        assertAsked()
        fake.refuses("stopTwoFactor", "Your password is needed again.", "step-up-required")
        compose.onNode(hasText("Turn it off") and isIn("Turn two-factor sign-in off?")).performClick()
        compose.onNodeWithText("Is it you?").assertExists()
        field("Password").write("my password")
        field("Code").write("654321")
        fake.answers.remove("stopTwoFactor")
        tap("Go on")
        assertAsked("stopTwoFactor 1", "stepUp 1 my password 654321", "stopTwoFactor 1")
        compose.onNodeWithText("Is it you?").assertDoesNotExist()
    }

    private fun isIn(dialog: String) = hasAnyAncestor(SemanticsMatcher.expectValue(SemanticsProperties.PaneTitle, dialog))

    @Test
    fun otherDevicesAreSignedOut() {
        openSecurity()
        compose.onNodeWithText("Last seen Dec 13").assertExists()
        compose.onNodeWithContentDescription("Sign out Firefox on Windows").performScrollTo()
        press("Sign out Firefox on Windows")
        compose.onNodeWithText("Sign all others out").performScrollTo()
        tap("Sign all others out")
        assertAsked("endSignIn 1 s2", "endOtherSignIns 1")
    }

    @Test
    fun aSignatureIsWritten() {
        fake.answers["identities"] = listOf(home, office)
        fake.answers["setIdentity"] = listOf(home, office.copy(isDefault = true))
        open("Addresses and signatures")
        snapshot("settings-addresses")
        tap("office@example.com")
        compose.waitForIdle()
        fun find(view: View): RichEdit? = view as? RichEdit
            ?: (view as? ViewGroup)?.let { group -> (0 until group.childCount).firstNotNullOfOrNull { find(group.getChildAt(it)) } }
        val editor = find(compose.activity.window.decorView)!!
        compose.runOnUiThread { editor.onCreateInputConnection(EditorInfo()).commitText("The office", 1) }
        press("Use it for new letters")
        snapshot("settings-signature")
        tap("Save")
        assertAsked("setIdentity 1 i2 The office The office true true")
        compose.onNodeWithText("The office, used for new letters").assertExists()
    }

    @Test
    fun foldersAndLabelsAreKept() {
        open("Folders and labels", dark = false)
        snapshot("settings-folders-light")
        press("New folder in House")
        field("Folder name").write("Kitchen")
        tap("Make it")
        press("Rename Garden")
        field("Folder name").performTextReplacement("Yard")
        tap("Save")
        press("Delete House")
        compose.waitForIdle()
        compose.onNodeWithText("Its mail, and that of the folders in it, goes to the trash.").assertExists()
        tap("Delete")
        assertAsked("addFolder 1 Kitchen f7", "renameFolder 1 f8 Yard", "deleteFolder 1 f7")

        press("Change Trips")
        compose.waitForIdle()
        snapshot("settings-label-light")
        tap("Cancel")
        press("Delete Trips")
        tap("Delete")
        assertAsked("deleteLabel 1 l1")
    }

    @Test
    fun sendersAreBlockedAndTrusted() {
        fake.answers["senders"] = listOf(Sender("e1", "example.net", false), Sender("e2", "noor@example.org", true))
        open("Senders")
        snapshot("settings-senders")
        field("An address, or a domain for everybody there").write("lee@example.org")
        tap("Trust")
        tap("Add")
        press("Take example.net off the list")
        assertAsked("saveSender 1 lee@example.org true", "deleteSender 1 e1")
    }

    @Test
    fun rulesAreMadeChangedAndDeleted() {
        fake.answers["rules"] = listOf(invoice)
        open("Rules")
        snapshot("settings-rules")
        compose.onNodeWithText(
            "If from has \"power\" and subject has \"invoice\" and it has files: move to House, label Invoices, mark as read.",
        ).assertExists()

        tap("Invoices")
        compose.waitForIdle()
        snapshot("settings-rule")
        field("Subject has").performTextReplacement("bill")
        compose.onNodeWithText("Save").performScrollTo()
        tap("Save")
        assertAsked("saveRule 1 ${invoice.copy(subjectContains = "bill")}")

        press("Delete Invoices")
        tap("Delete")
        assertAsked("deleteRule 1 r1")

        press("New rule")
        compose.waitForIdle()
        compose.onNodeWithText("Save").assertIsNotEnabled()
        goBack()
        compose.onNodeWithText("Rules").assertExists()
    }

    @Test
    fun aRuleIsSaidInWords() {
        val none = Rule("r", "r", null, null, null, null, null, null, markRead = false, star = false)
        val box = mailbox()
        assertEquals(
            "If to has \"office\" and it has no files: move to the trash, star.",
            inWords(none.copy(toContains = "office", hasAttachment = false, moveToFolderId = "gone", star = true), box),
        )
        assertEquals("If from has \"a\": nothing any more.", inWords(none.copy(fromContains = "a", addLabelId = "gone"), box))
    }
}
