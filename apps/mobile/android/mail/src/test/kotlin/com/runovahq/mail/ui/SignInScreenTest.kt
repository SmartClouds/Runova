package com.runovahq.mail.ui

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performTextInput
import org.junit.Assert.assertEquals
import org.junit.Test
import uniffi.runova_mail.MailView
import uniffi.runova_mail.SignInStep

class SignInScreenTest : ScreenTest() {
    private val field get() = compose.onNode(hasSetTextAction())

    /** The field as it is drawn, so a password in dots. */
    private val shown get() = field.fetchSemanticsNode().config[SemanticsProperties.EditableText].text

    @Test
    fun theFirstStepSendsTheAddress() {
        val sent = mutableListOf<String>()
        show(MailView(emptyList(), signIn(SignInStep.EMAIL)), MailIntents(submitEmail = { sent += it }))
        snapshot("sign-in-email")

        compose.onNodeWithText("Continue").assertIsNotEnabled()
        field.performTextInput("sam@example.com")
        compose.onNodeWithText("Continue").performClick()
        field.performImeAction()

        assertEquals(listOf("sam@example.com", "sam@example.com"), sent)
        compose.onNodeWithContentDescription("Back").assertDoesNotExist()
    }

    @Test
    fun thePasswordStepSaysWhichServerGetsIt() {
        val sent = mutableListOf<String>()
        show(MailView(emptyList(), signIn(SignInStep.PASSWORD)), MailIntents(submitPassword = { sent += it }))
        snapshot("sign-in-password")

        compose.onNodeWithText("sam@example.com").assertExists()
        compose.onNodeWithText("mail.example.com").assertExists()
        field.performTextInput("my password")
        assertEquals("•".repeat(11), shown.replace('\uFFFD', '•'))
        compose.onNodeWithText("Sign in").performClick()

        assertEquals(listOf("my password"), sent)
    }

    @Test
    fun aRefusalIsShownAndTheWordsStayInTheField() {
        show(MailView(emptyList(), signIn(SignInStep.SERVER, server = "")), dark = false)
        field.performTextInput("nowhere.org")

        val problem = "There is no Runova Mail server at nowhere.org."
        view = MailView(emptyList(), signIn(SignInStep.SERVER, server = "nowhere.org", problem = problem))
        compose.waitForIdle()
        snapshot("sign-in-server-light")

        compose.onNodeWithText(problem).assertExists()
        compose.onNodeWithText("nowhere.org").assertExists()
    }

    @Test
    fun nothingIsSentTwice() {
        var sent = 0
        show(MailView(emptyList(), signIn(SignInStep.CODE)), MailIntents(submitCode = { sent++ }))
        field.performTextInput("123456")
        view = MailView(emptyList(), signIn(SignInStep.CODE, busy = true))
        compose.waitForIdle()
        snapshot("sign-in-code-busy")

        compose.onNodeWithText("Checking the code…").assertIsNotEnabled()
        field.performImeAction()

        assertEquals(0, sent)
    }

    @Test
    fun theNextStepStartsEmptyAndTheWayBackWorks() {
        var back = 0
        show(MailView(emptyList(), signIn(SignInStep.PASSWORD)), MailIntents(back = { back++ }))
        field.performTextInput("the old one")
        view = MailView(emptyList(), signIn(SignInStep.NEW_PASSWORD))
        compose.waitForIdle()
        snapshot("sign-in-new-password")

        assertEquals("", shown)
        compose.onNodeWithContentDescription("Back").performClick()
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }

        assertEquals(2, back)
    }

    @Test
    fun addingAnAccountCanBeLeft() {
        var left = 0
        show(
            MailView(listOf(sam), signIn(SignInStep.EMAIL, canCancel = true)),
            MailIntents(cancelSignIn = { left++ }),
        )

        compose.onNodeWithContentDescription("Back").performClick()

        assertEquals(1, left)
    }
}
