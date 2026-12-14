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
import uniffi.runova_mail.SignInStep

class SignInScreenTest : ScreenTest() {
    private val field get() = compose.onNode(hasSetTextAction())

    /** The field as it is drawn, so a password in dots. */
    private val shown get() = field.fetchSemanticsNode().config[SemanticsProperties.EditableText].text

    @Test
    fun theFirstStepSendsTheAddress() {
        show(mailView(emptyList(), signIn(SignInStep.EMAIL)))
        snapshot("sign-in-email")

        compose.onNodeWithText("Continue").assertIsNotEnabled()
        field.performTextInput("sam@example.com")
        compose.onNodeWithText("Continue").performClick()
        field.performImeAction()

        assertAsked("submitEmail sam@example.com", "submitEmail sam@example.com")
        compose.onNodeWithContentDescription("Back").assertDoesNotExist()
    }

    @Test
    fun thePasswordStepSaysWhichServerGetsIt() {
        show(mailView(emptyList(), signIn(SignInStep.PASSWORD)))
        snapshot("sign-in-password")

        compose.onNodeWithText("sam@example.com").assertExists()
        compose.onNodeWithText("mail.example.com").assertExists()
        field.performTextInput("my password")
        assertEquals("•".repeat(11), shown.replace('\uFFFD', '•'))
        compose.onNodeWithText("Sign in").performClick()

        assertAsked("submitPassword my password")
    }

    @Test
    fun aRefusalIsShownAndTheWordsStayInTheField() {
        show(mailView(emptyList(), signIn(SignInStep.SERVER, server = "")), dark = false)
        field.performTextInput("nowhere.org")

        val problem = "There is no Runova Mail server at nowhere.org."
        view = mailView(emptyList(), signIn(SignInStep.SERVER, server = "nowhere.org", problem = problem))
        compose.waitForIdle()
        snapshot("sign-in-server-light")

        compose.onNodeWithText(problem).assertExists()
        compose.onNodeWithText("nowhere.org").assertExists()
    }

    @Test
    fun nothingIsSentTwice() {
        show(mailView(emptyList(), signIn(SignInStep.CODE)))
        field.performTextInput("123456")
        view = mailView(emptyList(), signIn(SignInStep.CODE, busy = true))
        compose.waitForIdle()
        snapshot("sign-in-code-busy")

        compose.onNodeWithText("Checking the code…").assertIsNotEnabled()
        field.performImeAction()

        assertAsked()
    }

    @Test
    fun theNextStepStartsEmptyAndTheWayBackWorks() {
        show(mailView(emptyList(), signIn(SignInStep.PASSWORD)))
        field.performTextInput("the old one")
        view = mailView(emptyList(), signIn(SignInStep.NEW_PASSWORD))
        compose.waitForIdle()
        snapshot("sign-in-new-password")

        assertEquals("", shown)
        compose.onNodeWithContentDescription("Back").performClick()
        goBack()

        assertAsked("back", "back")
    }

    @Test
    fun addingAnAccountCanBeLeft() {
        show(mailView(listOf(sam), signIn(SignInStep.EMAIL, canCancel = true)))

        compose.onNodeWithContentDescription("Back").performClick()

        assertAsked("cancelSignIn")
    }
}
