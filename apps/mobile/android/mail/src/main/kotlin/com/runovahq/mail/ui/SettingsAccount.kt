package com.runovahq.mail.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.BadgeTone
import com.runovahq.app.design.ButtonKind
import com.runovahq.app.design.RunovaBadge
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaChip
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaProgress
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTextField
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import uniffi.runova_mail.AccountView
import uniffi.runova_mail.SignedIn
import uniffi.runova_mail.TwoFactorKey

/** The shortest password the server takes. */
private const val MIN_PASSWORD = 12

@Composable
internal fun ProfilePage(account: AccountView, onBack: () -> Unit) {
    val core = LocalCore.current
    val profile = rememberRemote(account.id) { core.profile(account.id) }
    Page("Name and space", onBack, account.email) {
        Loaded(profile, rows = 2) { shown ->
            Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Group("Name") {
                    GroupBody {
                        var name by remember(shown.name) { mutableStateOf(shown.name) }
                        val asking = rememberAsking()
                        val isNew = name.isNotBlank() && name.trim() != shown.name
                        val save = {
                            if (isNew) asking.ask {
                                core.setName(account.id, name)
                                profile.again()
                            }
                        }
                        Named("Others see it next to your address", name, { name = it }, "Sam Reed", autofill = ContentType.PersonFullName, onDone = save)
                        Problem(asking.problem)
                        SaveButton(asking, isNew, save)
                    }
                }
                Group("Space") { GroupBody { Space(shown.usedBytes, shown.quotaBytes) } }
            }
        }
    }
}

@Composable
internal fun SaveButton(asking: Asking, isReady: Boolean, onSave: () -> Unit, text: String = "Save") {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
        RunovaButton(if (asking.isBusy) "Saving…" else text, onSave, enabled = isReady && !asking.isBusy)
    }
}

@Composable
private fun Space(used: Long, quota: Long) {
    val hasLimit = quota > 0
    RunovaText(
        if (hasLimit) "${sizeText(used)} of ${sizeText(quota)} used" else "${sizeText(used)} used",
        style = RunovaType.label,
    )
    if (hasLimit) RunovaProgress(used * 100.0 / quota)
}

@Composable
internal fun SecurityPage(account: AccountView, onBack: () -> Unit) {
    val core = LocalCore.current
    val profile = rememberRemote(account.id) { core.profile(account.id) }
    Page("Password and devices", onBack, account.email) {
        Loaded(profile, rows = 2) { shown ->
            Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                TwoFactor(account.id, shown.hasTwoFactor, profile::again)
                Password(account.id)
                Devices(account.id)
            }
        }
    }
}

@Composable
private fun Password(account: String) {
    val core = LocalCore.current
    var isOpen by remember { mutableStateOf(false) }
    var isDone by remember { mutableStateOf(false) }
    Group("Password") {
        SettingRow(
            "Change the password",
            if (isDone) "It is changed. Your other devices are signed out." else "Your other devices have to sign in again after that.",
            RunovaIcons.Key,
            tone = if (isDone) BadgeTone.Success else BadgeTone.Primary,
        ) { isOpen = true }
    }
    MailForm(isOpen.takeIf { it }, { "Change the password" }, { isOpen = false }) {
        var current by remember { mutableStateOf("") }
        var new by remember { mutableStateOf("") }
        val asking = rememberAsking()
        val isReady = current.isNotEmpty() && new.length >= MIN_PASSWORD
        val save = {
            if (isReady) asking.ask {
                core.changePassword(account, current, new)
                isOpen = false
                isDone = true
            }
        }
        Named("The one you have", current, { current = it }, "Password", isSecret = true, autofill = ContentType.Password)
        Named("The new one, $MIN_PASSWORD characters or more", new, { new = it }, "New password", isSecret = true, autofill = ContentType.NewPassword, onDone = save)
        Problem(asking.problem)
        FormButtons("Change it", asking, isReady, { isOpen = false }, save)
    }
}

@Composable
private fun TwoFactor(account: String, isOn: Boolean, onChanged: () -> Unit) {
    val core = LocalCore.current
    val asking = rememberAsking()
    var key by remember { mutableStateOf<TwoFactorKey?>(null) }
    var codes by remember { mutableStateOf<List<String>?>(null) }
    var leaving by remember { mutableStateOf<String?>(null) }
    Group("Two-factor sign-in") {
        SettingRow(
            "A code next to your password",
            "From an app on your phone. Somebody who finds out your password still cannot get in.",
            RunovaIcons.Shield,
            trailing = { RunovaBadge(if (isOn) "On" else "Off", if (isOn) BadgeTone.Success else BadgeTone.Neutral, dot = true) },
        )
        GroupBody {
            Problem(asking.problem)
            val text = if (isOn) "Turn it off" else "Turn it on"
            RunovaButton(
                if (asking.isBusy) "One moment…" else text,
                { if (isOn) leaving = account else asking.ask { key = core.startTwoFactor(account) } },
                Modifier.fillMaxWidth(),
                kind = if (isOn) ButtonKind.Danger else ButtonKind.Tint,
                enabled = !asking.isBusy,
            )
        }
    }
    MailDialog(
        leaving,
        title = { "Turn two-factor sign-in off?" },
        detail = { "Only your password protects your mail then." },
        action = "Turn it off",
        onDismiss = { leaving = null },
    ) {
        asking.ask {
            core.stopTwoFactor(account)
            onChanged()
        }
    }
    KeyForm(account, key, { key = null }) {
        key = null
        codes = it
    }
    CodesForm(codes) {
        codes = null
        onChanged()
    }
    ProofForm(account, isOn, asking)
}

@Composable
private fun KeyForm(account: String, key: TwoFactorKey?, onDismiss: () -> Unit, onDone: (List<String>) -> Unit) {
    val core = LocalCore.current
    val phone = LocalPhone.current
    MailForm(key, { "Add it to your authenticator app" }, onDismiss) { shown ->
        var code by remember { mutableStateOf("") }
        val asking = rememberAsking()
        val isReady = code.count(Char::isDigit) >= 6
        val save = { if (isReady) asking.ask { onDone(core.confirmTwoFactor(account, code)) } }
        RunovaText("Then enter the code that it shows.", color = RunovaTheme.colors.mutedForeground)
        RunovaButton("Open the app", { phone.openLink(shown.uri) }, Modifier.fillMaxWidth(), kind = ButtonKind.Tint, icon = RunovaIcons.External)
        Secret(shown.key, "Copy the key")
        RunovaTextField(code, { code = it }, "123 456", label = "Code", keyboard = KeyboardType.Number, autofill = ContentType.SmsOtpCode, onDone = save)
        Problem(asking.problem)
        FormButtons("Turn on", asking, isReady, onDismiss, save)
    }
}

/** The recovery codes are not shown again, so this one only closes with its button. */
@Composable
private fun CodesForm(codes: List<String>?, onDone: () -> Unit) {
    MailForm(codes, { "Two-factor sign-in is on" }, onDismiss = {}) { shown ->
        RunovaText(
            "Keep these recovery codes somewhere safe. Each lets you in once when you do not have your phone.",
            color = RunovaTheme.colors.mutedForeground,
        )
        Secret(shown.joinToString("\n"), "Copy the recovery codes")
        RunovaButton("I have saved them", onDone, Modifier.fillMaxWidth())
    }
}

@Composable
private fun Secret(text: String, label: String) {
    val phone = LocalPhone.current
    val colors = RunovaTheme.colors
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(colors.foreground.copy(alpha = 0.05f))
            .padding(start = 14.dp, end = 2.dp, top = 4.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RunovaText(text, Modifier.weight(1f), RunovaType.mono)
        RoundButton(RunovaIcons.Copy, label, isPlain = true) { phone.copy(text, isSecret = true) }
    }
}

@Composable
private fun Devices(account: String) {
    val core = LocalCore.current
    val asking = rememberAsking()
    val devices = rememberRemote(account) { core.signIns(account) }
    Loaded(devices, rows = 2) { all ->
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Group("Where you are signed in") {
                for (device in all.sortedByDescending { it.current }) {
                    Device(device) {
                        asking.ask {
                            core.endSignIn(account, device.id)
                            devices.again()
                        }
                    }
                }
                if (all.size > 1) {
                    GroupLine()
                    GroupBody {
                        RunovaButton(
                            "Sign all others out",
                            {
                                asking.ask {
                                    core.endOtherSignIns(account)
                                    devices.again()
                                }
                            },
                            Modifier.fillMaxWidth(),
                            kind = ButtonKind.Soft,
                            enabled = !asking.isBusy,
                        )
                    }
                }
            }
            Problem(asking.problem)
        }
    }
}

@Composable
private fun Device(device: SignedIn, onEnd: () -> Unit) {
    val isPhone = device.client == "android" || device.client == "ios"
    SettingRow(
        device.name,
        if (device.current) "This phone" else "Last seen ${LocalTimes.current.short(device.lastSeenAt)}",
        if (isPhone) RunovaIcons.Mobile else RunovaIcons.Globe,
        tone = if (device.current) BadgeTone.Success else BadgeTone.Neutral,
        trailing = if (device.current) null else {
            { RunovaChip("Sign out", onEnd, Modifier.semantics { contentDescription = "Sign out ${device.name}" }) }
        },
    )
}
