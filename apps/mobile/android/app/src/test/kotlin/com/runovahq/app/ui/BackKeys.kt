package com.runovahq.app.ui

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import org.junit.rules.TestRule

/** The phone's back key, as Android hands it to the app. */
fun <R : TestRule, A : ComponentActivity> AndroidComposeTestRule<R, A>.pressBack() {
    runOnUiThread { activity.onBackPressedDispatcher.onBackPressed() }
    waitForIdle()
}

/** Whether the app answers the back key itself. When it does not, Android takes it and leaves the app. */
fun <R : TestRule, A : ComponentActivity> AndroidComposeTestRule<R, A>.answersBack(): Boolean =
    activity.onBackPressedDispatcher.hasEnabledCallbacks()
