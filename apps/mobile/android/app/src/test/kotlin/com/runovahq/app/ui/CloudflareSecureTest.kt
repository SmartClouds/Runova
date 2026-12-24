package com.runovahq.app.ui

import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.captureRoboImage
import com.runovahq.app.design.RunovaTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import uniffi.runova_ffi.CloudflareCheckedRowView
import uniffi.runova_ffi.CloudflareChoiceView
import uniffi.runova_ffi.CloudflareDoorView
import uniffi.runova_ffi.CloudflareOriginMode
import uniffi.runova_ffi.CloudflareOriginView
import uniffi.runova_ffi.CloudflareScreen
import uniffi.runova_ffi.CloudflareSecureAccessView
import uniffi.runova_ffi.CloudflareSecureFormView
import uniffi.runova_ffi.CloudflareSecureStage
import uniffi.runova_ffi.CloudflareStepState
import uniffi.runova_ffi.CloudflareStepView
import uniffi.runova_ffi.CloudflareTone
import uniffi.runova_ffi.ConnectionPhase
import uniffi.runova_ffi.ConnectionView

@OptIn(ExperimentalRoborazziApi::class)
private val SCREENSHOTS = RoborazziOptions(
    compareOptions = RoborazziOptions.CompareOptions(changeThreshold = 0.01f),
)

private val closed = listOf("80", "443", "SSH").map { CloudflareDoorView("$it closed", false) }

private val on = CloudflareSecureAccessView(
    stage = CloudflareSecureStage.ON,
    headline = "On: only your own name leads in",
    tone = CloudflareTone.GOOD,
    text = "If the name stops answering, the server opens SSH again by itself and closes it once the name is back.",
    domain = "runova-prod.example.com",
    works = true,
    doors = closed,
    form = null,
    risks = emptyList(),
    risksText = null,
    accepted = false,
    steps = emptyList(),
    notes = emptyList(),
    problem = null,
    primaryLabel = null,
    canPrimary = false,
    canUndo = false,
    canCheck = true,
    canTurnOff = true,
    busy = false,
    proof = null,
)

private val form = on.copy(
    stage = CloudflareSecureStage.FORM,
    headline = "Off: every address can try this server's ports",
    tone = CloudflareTone.WARNING,
    text = "No port closes until the computer has got in through the new name. If a step fails, the ports stay as they are.",
    form = CloudflareSecureFormView(
        "runova-prod", listOf("example.com", "example.org"), "example.com",
        "runova-prod.example.com is free. Runova adds its DNS record for you.", false, true, true,
        "Terminals and files in Runova keep working, through Cloudflare. Other SSH programs stop getting in.",
    ),
    primaryLabel = "Turn on secure access",
    canPrimary = true,
    canCheck = false,
    canTurnOff = false,
)

private val failed = on.copy(
    stage = CloudflareSecureStage.FAILED,
    headline = "It stopped on the way",
    tone = CloudflareTone.BAD,
    text = "Try again goes on from where it stopped. Undo takes back what was made.",
    doors = emptyList(),
    steps = listOf(
        CloudflareStepView("Check the server and the name", CloudflareStepState.DONE, null),
        CloudflareStepView("Get the web server ready", CloudflareStepState.DONE, null),
        CloudflareStepView("Connect the server to Cloudflare and add the DNS record", CloudflareStepState.DONE, null),
        CloudflareStepView("Answer at runova-prod.example.com", CloudflareStepState.DONE, null),
        CloudflareStepView("Get in through runova-prod.example.com from the computer", CloudflareStepState.FAILED, null),
        CloudflareStepView("Close ports 80 and 443", CloudflareStepState.WAITING, null),
        CloudflareStepView("Move SSH behind Cloudflare", CloudflareStepState.WAITING, null),
    ),
    problem = "runova-prod.example.com did not answer in time. No port was closed, so you can still get in as before.",
    primaryLabel = "Try again",
    canPrimary = true,
    canUndo = true,
    canCheck = false,
    canTurnOff = false,
)

private fun view(secure: CloudflareSecureAccessView) = appView(
    connection = ConnectionView(1, "Sam's desk", ConnectionPhase.CONNECTED, null, true, null),
    cloudflare = CloudflareScreen(
        false, true, null, emptyList(), null, null, null, null, null, null, null, null, null, null,
        listOf(CloudflareChoiceView("srv-1", "prod")),
        CloudflareOriginView(
            "srv-1", "prod", false, null, true, true, CloudflareOriginMode.TUNNEL, false, null, null, null, null, null, null, secure,
        ),
        null, null, null,
    ),
)

@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w390dp-h844dp-xxhdpi")
class CloudflareSecureTest {
    @get:Rule val compose = createComposeRule()

    private fun show(secure: CloudflareSecureAccessView, cloudflare: CloudflareIntents = CloudflareIntents(), dark: Boolean = true) {
        compose.setContent {
            RunovaTheme(dark = dark) { AppRoot(view(secure), "cloudflare", {}, AppIntents(cloudflare = cloudflare)) }
        }
    }

    private fun snapshot(name: String) {
        compose.onRoot().captureRoboImage("src/test/snapshots/$name.png", SCREENSHOTS)
    }

    @Test
    fun oneNameAndOneButtonTurnItOn() {
        val sent = mutableListOf<String>()
        show(
            form,
            CloudflareIntents(
                secureName = { sent += "name $it" },
                secureZone = { sent += "zone $it" },
                secureCloseSsh = { sent += "ssh $it" },
                secureGo = { sent += "go" },
            ),
        )

        snapshot("cloudflare-secure")
        compose.onNodeWithContentDescription("Name for this server").performTextReplacement("core")
        compose.onNodeWithText(".example.org").performClick()
        compose.onNodeWithContentDescription("Close SSH as well").performScrollTo().performClick()
        compose.onNodeWithText("Turn on secure access").performScrollTo().performClick()
        assertEquals(listOf("name core", "zone example.org", "ssh false", "go"), sent)
    }

    @Test
    fun theFormReadsTheSameInTheLight() {
        show(form, dark = false)
        snapshot("cloudflare-secure-light")
    }

    @Test
    fun aStoppedRunOffersTryAgainAndUndo() {
        val sent = mutableListOf<String>()
        show(failed, CloudflareIntents(secureGo = { sent += "again" }, secureUndo = { sent += "undo" }))

        snapshot("cloudflare-secure-failed")
        compose.onNodeWithText("Try again").performScrollTo().performClick()
        compose.onNodeWithText("Undo").performScrollTo().performClick()
        assertEquals(listOf("again", "undo"), sent)
    }

    @Test
    fun onceOnItShowsClosedDoorsAndKeepsTheRestUnderAdvanced() {
        val sent = mutableListOf<String>()
        show(on, CloudflareIntents(secureCheck = { sent += "check" }, secureTurnOff = { sent += "off" }))

        snapshot("cloudflare-secure-on")
        compose.onNodeWithText("SSH closed").assertExists()
        compose.onNodeWithText("How Cloudflare reaches this server").assertDoesNotExist()
        compose.onNodeWithText("Check now").performClick()
        compose.onNodeWithText("Turn off secure access").performClick()
        compose.onNodeWithText("Advanced: tunnel and IP lock").performScrollTo().performClick()
        compose.onNodeWithText("How Cloudflare reaches this server").assertExists()
        assertEquals(listOf("check", "off"), sent)
    }

    @Test
    fun sitesThatNeedThePortsAreNamedBeforeTheyClose() {
        val accepted = mutableListOf<Boolean>()
        show(
            form.copy(
                risks = listOf(CloudflareCheckedRowView("mail.example.com", "Receives mail, which cannot go through Cloudflare", false, null)),
                risksText = "This needs ports 80 and 443 open, so they stay open, and SSH with them.",
            ),
            CloudflareIntents(secureAccept = { accepted += it }),
        )

        compose.onNodeWithText("mail.example.com").performScrollTo().assertExists()
        compose.onNodeWithContentDescription("Close the ports anyway").performScrollTo().performClick()
        assertEquals(listOf(true), accepted)
    }

    @Test
    fun thePasswordIsAskedForInPlace() {
        val sent = mutableListOf<Pair<String, String>>()
        show(form.copy(proof = "Confirm your password."), CloudflareIntents(secureProve = { p, c -> sent += p to c }))

        compose.onNodeWithText("Confirm").performScrollTo().assertIsNotEnabled()
        compose.onNodeWithContentDescription("Password on the server core").performScrollTo().performTextInput("hunter2")
        compose.onNodeWithText("Confirm").performScrollTo().performClick()
        assertEquals(listOf("hunter2" to ""), sent)
    }
}
