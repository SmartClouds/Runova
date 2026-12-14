package com.runovahq.mail.ui

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import com.runovahq.app.design.BadgeTone
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaChip
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaToggle
import com.runovahq.app.design.RunovaType
import uniffi.runova_mail.PushAccountView
import uniffi.runova_mail.PushState
import uniffi.runova_mail.PushView

/** One line for the overview of the settings. */
internal fun pushLine(push: PushView, mayNotify: Boolean): String = when {
    !push.isOn -> "Off"
    !mayNotify -> "Not allowed on this phone"
    push.accounts.any { it.state == PushState.FAILED || it.state == PushState.NOT_CONNECTED } -> "Not on for every account"
    else -> "On"
}

@Composable
internal fun NotificationsPage(push: PushView, lock: LockState, onBack: () -> Unit) {
    val core = LocalCore.current
    val phone = LocalPhone.current
    Page("Notifications", onBack, "For every account on this phone") {
        if (push.isOn) {
            Group {
                SettingRow(
                    "New mail",
                    push.email,
                    RunovaIcons.Notifications,
                    trailing = { RunovaToggle(true, { core.stopPush() }, "Notifications") },
                )
                if (!phone.mayNotify) NotAllowed()
                if (push.problem != null) GroupBody { Problem(push.problem) }
            }
            if (push.accounts.isNotEmpty()) Group("Accounts") { push.accounts.forEach { Told(it) } }
            Group("This phone") {
                SettingRow("Sound and looks", "How each account rings, in the phone's settings", RunovaIcons.Sliders) { phone.openNotificationSettings() }
            }
            if (!push.hasToken && !push.isBusy) {
                Hint("This phone waits for its address from Google. Without Google Play services it does not get one, and is not told of new mail.")
            }
        } else {
            Start(push)
        }
        Hint(
            if (lock.isOn) "With app lock on, a notification says only that there is mail, and for whom."
            else "What a notification says comes from your own mail server. Runova learns only that there is something new, never who wrote or what.",
        )
    }
}

@Composable
private fun Start(push: PushView) {
    val core = LocalCore.current
    val phone = LocalPhone.current
    val asking = rememberAsking()
    var isRefused by remember { mutableStateOf(false) }
    Group {
        SettingRow("Be told of new mail", "Also while the app is closed", RunovaIcons.Notifications)
        if (!phone.canBeWoken) {
            GroupBody { Quiet("This copy of the app was made without Google's notification service, so it can not be woken for new mail.") }
            return@Group
        }
        GroupBody {
            Quiet("Runova wakes your phone when mail comes in. For that you sign in once with a Runova account, which is free. Your mail works without it.")
            Problem(push.problem ?: asking.problem)
            val isBusy = push.isBusy || asking.isBusy
            RunovaButton(
                if (isBusy) "One moment…" else "Turn on",
                {
                    phone.askToNotify { isAllowed ->
                        isRefused = !isAllowed
                        if (isAllowed) asking.ask { phone.openLink(core.pushLink()) }
                    }
                },
                Modifier.fillMaxWidth(),
                enabled = !isBusy,
                icon = RunovaIcons.Notifications,
            )
        }
        if (isRefused) NotAllowed()
    }
}

@Composable
private fun NotAllowed() {
    val phone = LocalPhone.current
    GroupBody {
        Problem("This phone does not let Runova Mail notify you.")
        RunovaChip("Phone settings", phone::openNotificationSettings, icon = RunovaIcons.External)
    }
}

@Composable
private fun Told(account: PushAccountView) {
    val (icon, tone) = when (account.state) {
        PushState.ON -> RunovaIcons.Success to BadgeTone.Success
        PushState.WAITING -> RunovaIcons.Clock to BadgeTone.Neutral
        PushState.NOT_CONNECTED -> RunovaIcons.Warning to BadgeTone.Warning
        PushState.FAILED -> RunovaIcons.Error to BadgeTone.Danger
    }
    SettingRow(account.email, wordsFor(account), icon, tone)
}

private fun wordsFor(account: PushAccountView): String = when (account.state) {
    PushState.ON -> "You are told of new mail"
    PushState.WAITING -> "Setting it up"
    PushState.NOT_CONNECTED -> "Its server is not connected to Runova yet. An admin does that in the server's settings."
    PushState.FAILED -> account.problem ?: "It did not work"
}

@Composable
private fun Quiet(text: String) = RunovaText(text, style = RunovaType.small, color = RunovaTheme.colors.mutedForeground)
