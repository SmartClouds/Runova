package com.runovahq.mail.ui

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.captureRoboImage
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import uniffi.runova_mail.MailView

@OptIn(ExperimentalRoborazziApi::class)
private val SCREENSHOTS = RoborazziOptions(
    compareOptions = RoborazziOptions.CompareOptions(changeThreshold = 0.01f),
)

/** A screen in the whole app, as the core's view makes it. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w390dp-h844dp-xxhdpi", application = android.app.Application::class)
abstract class ScreenTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    protected val fake = FakeCore()
    protected val phone = FakePhone(fake.asked)

    /** What the core and the phone were asked, in order. */
    protected val asked get() = fake.asked

    /** Change it to see what the app does when the core pushes another view. */
    protected var view by mutableStateOf<MailView?>(null)

    /** What the letter that is drawn was given. There is no web view in a test. */
    protected var page: LetterPage? = null

    protected fun show(start: MailView?, lock: LockState = LockState(), dark: Boolean = true) {
        view = start
        compose.setContent {
            CompositionLocalProvider(
                LocalLetterPage provides { shown ->
                    page = shown
                    val ink = if (dark) Color(0xFFE6E6EA) else Color(0xFF1B1B1F)
                    RunovaText(shown.document, Modifier.fillMaxWidth().padding(8.dp), color = ink)
                },
            ) { RunovaTheme(dark) { MailRoot(view, lock, fake.core, phone, "4.9.0", times) } }
        }
        compose.waitForIdle()
    }

    protected fun snapshot(name: String) {
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("src/test/snapshots/$name.png", SCREENSHOTS)
    }

    protected fun tap(text: String) {
        compose.onNodeWithText(text).performClick()
    }

    protected fun press(label: String) {
        compose.onNodeWithContentDescription(label).performClick()
    }

    protected fun goBack() {
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()
    }

    /** What was asked since the last time, so each step of a test is about itself. */
    protected fun assertAsked(vararg what: String) {
        compose.waitForIdle()
        assertEquals(what.toList(), asked.toList())
        asked.clear()
    }
}

/** Puts words into a field, as somebody types them. */
fun SemanticsNodeInteraction.write(text: String) = performTextInput(text)
