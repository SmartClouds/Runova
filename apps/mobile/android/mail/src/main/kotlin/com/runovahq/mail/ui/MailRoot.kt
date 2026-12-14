package com.runovahq.mail.ui

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import com.runovahq.mail.R
import uniffi.runova_mail.MailView

/** What the screens can ask for. Everything about mail is decided in the Rust core. */
data class MailIntents(
    val startSignIn: () -> Unit = {},
    val signInAgain: (account: String) -> Unit = {},
    val cancelSignIn: () -> Unit = {},
    val back: () -> Unit = {},
    val submitEmail: (String) -> Unit = {},
    val submitServer: (String) -> Unit = {},
    val submitPassword: (String) -> Unit = {},
    val submitCode: (String) -> Unit = {},
    val submitNewPassword: (String) -> Unit = {},
    val switchAccount: (String) -> Unit = {},
    val signOut: (String) -> Unit = {},
    val lock: LockIntents = LockIntents(),
)

data class LockIntents(val unlock: () -> Unit = {}, val turn: (on: Boolean) -> Unit = {})

data class LockState(val isOn: Boolean = false, val isLocked: Boolean = false, val problem: String? = null)

@Composable
fun MailRoot(view: MailView?, lock: LockState, intents: MailIntents, version: String) {
    Box(Modifier.fillMaxSize().background(RunovaTheme.colors.card)) {
        when {
            // Nothing behind the lock is composed, so nothing reaches a screen reader either.
            lock.isLocked -> LockScreen(intents.lock)
            view == null -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { MailLogo(112.dp) }
            else -> AnimatedContent(
                view,
                contentKey = { it.signIn != null },
                transitionSpec = {
                    (fadeIn(tween(220)) + scaleIn(tween(220), initialScale = 0.97f)) togetherWith fadeOut(tween(140))
                },
                label = "screen",
            ) { shown ->
                val signIn = shown.signIn
                if (signIn != null) {
                    SignInScreen(signIn, intents)
                } else {
                    AccountsScreen(shown.accounts, lock, intents, version)
                }
            }
        }
    }
}

@Composable
fun MailLogo(size: Dp, modifier: Modifier = Modifier) {
    val isDark = RunovaTheme.colors.background.luminance() < 0.5f
    Image(
        painterResource(if (isDark) R.drawable.mail_logo else R.drawable.mail_logo_light),
        contentDescription = null,
        modifier = modifier.size(size),
    )
}

@Composable
private fun LockScreen(intents: LockIntents) {
    // The phone's own prompt opens by itself. The button is for after it was sent away.
    LaunchedEffect(Unit) { intents.unlock() }
    Column(
        Modifier.fillMaxSize().systemBarsPadding().padding(32.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        MailLogo(112.dp)
        Spacer(Modifier.height(8.dp))
        RunovaText("Runova Mail is locked", style = RunovaType.heading, align = TextAlign.Center)
        Spacer(Modifier.height(24.dp))
        RunovaButton(
            "Unlock",
            onClick = intents.unlock,
            modifier = Modifier.widthIn(max = 280.dp).fillMaxWidth(),
            icon = RunovaIcons.Fingerprint,
        )
    }
}
