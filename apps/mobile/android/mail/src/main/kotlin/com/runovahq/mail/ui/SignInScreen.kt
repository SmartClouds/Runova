package com.runovahq.mail.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTextField
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaTopBar
import com.runovahq.app.design.RunovaType
import uniffi.runova_mail.MailCoreInterface
import uniffi.runova_mail.SignInStep
import uniffi.runova_mail.SignInView

/** What one step of the sign-in says and asks for. */
private class StepText(
    val title: String,
    val detail: String,
    val field: String,
    val example: String,
    val action: String,
    val busy: String,
    val icon: String,
    val keyboard: KeyboardType,
    val autofill: ContentType?,
    val send: (String) -> Unit,
)

private fun textOf(view: SignInView, core: MailCoreInterface): StepText = when (view.step) {
    SignInStep.EMAIL -> StepText(
        "Sign in to your mail",
        "Your mail stays on your own server. This app talks to it directly.",
        "Email address", "you@example.com", "Continue", "Looking for your server…",
        RunovaIcons.Envelope, KeyboardType.Email, ContentType.EmailAddress, core::submitEmail,
    )
    SignInStep.SERVER -> StepText(
        "Where is your mail server?",
        "There is none at the usual address for ${view.email}. Enter the address you open your mail at in a browser.",
        "Server address", "mail.example.com", "Continue", "Looking for your server…",
        RunovaIcons.Server, KeyboardType.Uri, null, core::submitServer,
    )
    SignInStep.PASSWORD -> StepText(
        "Enter your password", "",
        "Password", "Password", "Sign in", "Signing in…",
        RunovaIcons.Lock, KeyboardType.Password, ContentType.Password, core::submitPassword,
    )
    SignInStep.CODE -> StepText(
        "Enter your code",
        "From your authenticator app. One of your recovery codes works too.",
        "Code", "123 456", "Sign in", "Checking the code…",
        RunovaIcons.Shield, KeyboardType.Text, ContentType.SmsOtpCode, core::submitCode,
    )
    SignInStep.NEW_PASSWORD -> StepText(
        "Choose your own password",
        "Somebody else picked the one you signed in with. Yours needs at least 12 characters.",
        "New password", "New password", "Save and go on", "Saving…",
        RunovaIcons.Key, KeyboardType.Password, ContentType.NewPassword, core::submitNewPassword,
    )
}

@Composable
fun SignInScreen(view: SignInView) {
    val core = LocalCore.current
    val isFirst = view.step == SignInStep.EMAIL
    val leave = { if (isFirst) core.cancelSignIn() else core.back() }
    val canLeave = !isFirst || view.canCancel
    BackHandler(canLeave, leave)
    Column(Modifier.fillMaxSize().systemBarsPadding().imePadding()) {
        // The bar keeps its place on the first step, so nothing jumps when the arrow comes.
        Box(Modifier.heightIn(min = 56.dp)) { if (canLeave) RunovaTopBar("", onBack = leave) }
        Column(
            Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 28.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            MailLogo(104.dp)
            Spacer(Modifier.height(12.dp))
            AnimatedContent(
                view,
                contentKey = { it.step },
                transitionSpec = {
                    val way = if (targetState.step >= initialState.step) 1 else -1
                    (fadeIn(tween(240, 60)) + slideInHorizontally(tween(300)) { way * it / 5 }) togetherWith
                        (fadeOut(tween(140)) + slideOutHorizontally(tween(300)) { -way * it / 5 })
                },
                label = "step",
            ) { Step(it) }
            Spacer(Modifier.height(48.dp))
        }
    }
}

@Composable
private fun Step(view: SignInView) {
    val colors = RunovaTheme.colors
    val text = textOf(view, LocalCore.current)
    var value by remember { mutableStateOf(if (view.step == SignInStep.EMAIL) view.email else "") }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    val send = { if (!view.busy && value.isNotBlank()) text.send(value) }
    Column(Modifier.widthIn(max = 420.dp).fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        RunovaText(text.title, style = RunovaType.heading, align = TextAlign.Center)
        Spacer(Modifier.height(8.dp))
        if (view.step == SignInStep.PASSWORD) {
            WhoAndWhere(view)
        } else {
            RunovaText(text.detail, color = colors.mutedForeground, align = TextAlign.Center)
        }
        Spacer(Modifier.height(24.dp))
        RunovaTextField(
            value,
            { value = it },
            placeholder = text.example,
            secure = text.keyboard == KeyboardType.Password,
            icon = text.icon,
            label = text.field,
            keyboard = text.keyboard,
            autofill = text.autofill,
            focus = focus,
            onDone = send,
        )
        // It stays readable while it folds away.
        var said by remember { mutableStateOf("") }
        view.problem?.let { said = it }
        AnimatedVisibility(
            view.problem != null,
            enter = fadeIn() + expandVertically(),
            exit = fadeOut() + shrinkVertically(),
        ) {
            Row(
                Modifier.fillMaxWidth().padding(start = 6.dp, end = 6.dp, top = 12.dp)
                    .semantics { liveRegion = LiveRegionMode.Polite },
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                RunovaIcon(RunovaIcons.Warning, Modifier.padding(top = 2.dp), size = 13.dp, color = colors.destructive)
                RunovaText(said, style = RunovaType.label, color = colors.destructive)
            }
        }
        Spacer(Modifier.height(16.dp))
        RunovaButton(
            if (view.busy) text.busy else text.action,
            onClick = send,
            modifier = Modifier.fillMaxWidth(),
            enabled = !view.busy && value.isNotBlank(),
        )
    }
}

/** Whose password it is and which server gets it. */
@Composable
private fun WhoAndWhere(view: SignInView) {
    val colors = RunovaTheme.colors
    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        RunovaText(view.email, color = colors.mutedForeground, align = TextAlign.Center)
        Row(
            Modifier.clip(CircleShape).background(colors.primary.copy(alpha = 0.12f))
                .padding(horizontal = 12.dp, vertical = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            RunovaIcon(RunovaIcons.Lock, size = 10.dp, color = colors.primary)
            RunovaText(view.server, style = RunovaType.small, color = colors.primary, maxLines = 1)
        }
    }
}
