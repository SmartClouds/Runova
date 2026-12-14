package com.runovahq.mail.ui

import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onRoot
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.captureRoboImage
import com.runovahq.app.design.RunovaTheme
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import uniffi.runova_mail.AccountView
import uniffi.runova_mail.MailView
import uniffi.runova_mail.MailboxView
import uniffi.runova_mail.PreferencesView
import uniffi.runova_mail.SignInStep
import uniffi.runova_mail.SignInView

@OptIn(ExperimentalRoborazziApi::class)
private val SCREENSHOTS = RoborazziOptions(
    compareOptions = RoborazziOptions.CompareOptions(changeThreshold = 0.01f),
)

val sam = AccountView("1", "sam@example.com", "Sam Reed", "mail.example.com", "SR", 0u, true, false, 3u)
val kim = AccountView("2", "kim@example.com", "Kim Vos", "mail.example.com", "KV", 2u, false, false, 0u)

fun mailView(accounts: List<AccountView>, signIn: SignInView?, mailbox: MailboxView? = null) = MailView(
    accounts = accounts,
    mailbox = mailbox,
    search = null,
    reader = null,
    composer = null,
    notice = null,
    preferences = PreferencesView(10u, false, emptyList()),
    signIn = signIn,
)

fun signIn(
    step: SignInStep,
    server: String = "mail.example.com",
    busy: Boolean = false,
    problem: String? = null,
    canCancel: Boolean = false,
) = SignInView(step, if (step == SignInStep.EMAIL) "" else "sam@example.com", server, busy, problem, canCancel)

/** A screen in the whole app, as the core's view makes it. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w390dp-h844dp-xxhdpi", application = android.app.Application::class)
abstract class ScreenTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    /** Change it to see what the app does when the core pushes another view. */
    protected var view by mutableStateOf<MailView?>(null)

    protected fun show(
        start: MailView?,
        intents: MailIntents = MailIntents(),
        lock: LockState = LockState(),
        dark: Boolean = true,
    ) {
        view = start
        compose.setContent { RunovaTheme(dark) { MailRoot(view, lock, intents, "4.9.0") } }
    }

    protected fun snapshot(name: String) {
        compose.onRoot().captureRoboImage("src/test/snapshots/$name.png", SCREENSHOTS)
    }
}
