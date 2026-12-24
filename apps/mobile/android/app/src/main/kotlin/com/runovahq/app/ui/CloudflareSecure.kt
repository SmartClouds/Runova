package com.runovahq.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.BadgeTone
import com.runovahq.app.design.ButtonKind
import com.runovahq.app.design.RunovaBadge
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaCard
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTextField
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import uniffi.runova_ffi.CloudflareSecureAccessView
import uniffi.runova_ffi.CloudflareSecureFormView
import uniffi.runova_ffi.CloudflareSecureStage

/**
 * Secure access: the server behind one name, with its ports closed. The computer does the work, so
 * this shows what it will come to, the steps as they happen, and how it stands.
 */
@Composable
internal fun SecureAccessCard(secure: CloudflareSecureAccessView, serverId: String, intents: CloudflareIntents) {
    val colors = RunovaTheme.colors
    RunovaCard(Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            StateLine(secure.headline, secure.tone, secure.stage == CloudflareSecureStage.RUNNING)
            secure.form?.let { NameAndSsh(it, serverId, secure.busy, intents) }
            if (secure.doors.isNotEmpty()) WaysIn(secure)
            if (secure.risks.isNotEmpty()) Risks(secure, intents)
            if (secure.steps.isNotEmpty()) StepList(secure.steps, numbered = false)
            secure.problem?.let { ErrorText(it) }
            secure.notes.forEach { RunovaText(it, style = RunovaType.small, color = colors.mutedForeground) }
            secure.text?.let { RunovaText(it, style = RunovaType.small, color = colors.mutedForeground) }
            val proof = secure.proof
            if (proof != null) {
                Proof(proof, secure.busy, intents)
            } else {
                Actions(secure, intents)
            }
        }
    }
}

@Composable
private fun NameAndSsh(form: CloudflareSecureFormView, serverId: String, busy: Boolean, intents: CloudflareIntents) {
    val colors = RunovaTheme.colors
    var label by remember(serverId) { mutableStateOf(form.label) }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        RunovaText("Name for this server", style = RunovaType.label)
        RunovaTextField(
            label,
            {
                label = it
                intents.secureName(it)
            },
            "runova",
            label = "Name for this server",
            keyboard = KeyboardType.Uri,
        )
        if (form.zones.size > 1) {
            ChoiceChips(form.zones.map { it to ".$it" }, form.zone, enabled = !busy) { intents.secureZone(it) }
        }
        RunovaText(
            form.nameText,
            style = RunovaType.small,
            color = if (form.nameBad) colors.destructive else colors.mutedForeground,
        )
    }
    SwitchRow(
        "Close SSH as well",
        form.sshText,
        RunovaIcons.Lock,
        form.closeSsh,
        form.canCloseSsh && !busy,
    ) { intents.secureCloseSsh(it) }
}

/** The name on one line, the server's own ports on the next: which way is open. */
@Composable
private fun WaysIn(secure: CloudflareSecureAccessView) {
    val colors = RunovaTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (secure.stage == CloudflareSecureStage.FORM) {
            RunovaText("Once it is on", style = RunovaType.caption, color = colors.mutedForeground)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            RunovaIcon(RunovaIcons.Globe, size = 14.dp, color = if (secure.works) colors.primary else colors.destructive)
            RunovaText(secure.domain, Modifier.weight(1f), RunovaType.labelStrong)
            RunovaBadge(
                if (secure.works) "Your way in" else "No answer",
                if (secure.works) BadgeTone.Success else BadgeTone.Danger,
                dot = true,
            )
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            val open = secure.doors.any { it.open }
            RunovaIcon(
                if (open) RunovaIcons.Unlock else RunovaIcons.Lock,
                size = 14.dp,
                color = if (open) colors.warning else colors.primary,
            )
            Wrap(Modifier.weight(1f)) {
                secure.doors.forEach { door ->
                    RunovaBadge(door.label, if (door.open) BadgeTone.Warning else BadgeTone.Primary)
                }
            }
        }
    }
}

@Composable
private fun Risks(secure: CloudflareSecureAccessView, intents: CloudflareIntents) {
    val colors = RunovaTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        secure.risks.forEach { risk ->
            Column {
                RunovaText(risk.label, style = RunovaType.mono, maxLines = 1)
                RunovaText(risk.text, style = RunovaType.small, color = colors.warning)
            }
        }
        SwitchRow(
            "Close the ports anyway",
            secure.risksText.orEmpty(),
            RunovaIcons.Warning,
            secure.accepted,
            !secure.busy,
        ) { intents.secureAccept(it) }
    }
}

@Composable
private fun Proof(words: String, busy: Boolean, intents: CloudflareIntents) {
    var password by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        RunovaText(words, style = RunovaType.label)
        RunovaTextField(
            password,
            { password = it },
            "Password",
            secure = true,
            icon = RunovaIcons.Key,
            label = "Password on the server core",
        )
        RunovaTextField(
            code,
            { code = it },
            "Or a code from your authenticator app",
            label = "Authenticator code",
            keyboard = KeyboardType.Number,
        )
        Wrap {
            RunovaButton(
                "Confirm",
                { intents.secureProve(password, code) },
                enabled = !busy && (password.isNotEmpty() || code.isNotBlank()),
                icon = RunovaIcons.Check,
            )
            RunovaButton("Cancel", intents.secureCancelProof, kind = ButtonKind.Soft, enabled = !busy)
        }
    }
}

@Composable
private fun Actions(secure: CloudflareSecureAccessView, intents: CloudflareIntents) {
    if (secure.primaryLabel == null && !secure.canUndo && !secure.canCheck && !secure.canTurnOff) return
    Wrap {
        secure.primaryLabel?.let { label ->
            RunovaButton(
                if (secure.busy) "Working" else label,
                intents.secureGo,
                enabled = secure.canPrimary && !secure.busy,
                icon = if (secure.stage == CloudflareSecureStage.FAILED) RunovaIcons.Refresh else RunovaIcons.Shield,
            )
        }
        if (secure.canUndo) {
            RunovaButton("Undo", intents.secureUndo, kind = ButtonKind.Soft, enabled = !secure.busy, icon = RunovaIcons.Undo)
        }
        if (secure.canCheck) {
            RunovaButton("Check now", intents.secureCheck, kind = ButtonKind.Soft, enabled = !secure.busy, icon = RunovaIcons.Refresh)
        }
        if (secure.canTurnOff) {
            RunovaButton("Turn off secure access", intents.secureTurnOff, kind = ButtonKind.Danger, enabled = !secure.busy)
        }
    }
}
