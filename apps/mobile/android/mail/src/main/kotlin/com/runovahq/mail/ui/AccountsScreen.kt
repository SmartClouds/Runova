package com.runovahq.mail.ui

import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.BadgeTone
import com.runovahq.app.design.RunovaAvatar
import com.runovahq.app.design.RunovaBadge
import com.runovahq.app.design.RunovaIconTile
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaScreen
import com.runovahq.app.design.RunovaSectionTitle
import com.runovahq.app.design.RunovaShape
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaToggle
import com.runovahq.app.design.RunovaType
import com.runovahq.app.design.runovaGlass
import uniffi.runova_mail.AccountView

@Composable
fun AccountsScreen(accounts: List<AccountView>, lock: LockState, intents: MailIntents, version: String) {
    var leaving by remember { mutableStateOf<AccountView?>(null) }
    Box(Modifier.fillMaxSize()) {
        Box(Modifier.systemBarsPadding()) {
            RunovaScreen("Accounts", trailing = { RoundButton(RunovaIcons.Add, "Add an account", intents.startSignIn) }) {
                Column(
                    Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 14.dp, vertical = 14.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Column(Modifier.widthIn(max = 560.dp)) {
                        for (account in accounts) {
                            AccountCard(account, intents) { leaving = account }
                            Spacer(Modifier.height(10.dp))
                        }
                        Spacer(Modifier.height(14.dp))
                        RunovaSectionTitle("Privacy")
                        Spacer(Modifier.height(8.dp))
                        LockCard(lock, intents.lock)
                        Spacer(Modifier.height(24.dp))
                        RunovaText(
                            "Runova Mail $version",
                            Modifier.fillMaxWidth(),
                            style = RunovaType.small,
                            color = RunovaTheme.colors.mutedForeground,
                            align = TextAlign.Center,
                        )
                    }
                }
            }
        }
        MailDialog(
            leaving,
            title = { "Sign out of ${it.email}?" },
            detail = { "Its mail is taken off this phone. It stays on ${it.server}." },
            action = "Sign out",
            onDismiss = { leaving = null },
            onConfirm = { intents.signOut(it.id) },
        )
    }
}

@Composable
private fun AccountCard(account: AccountView, intents: MailIntents, onSignOut: () -> Unit) {
    val colors = RunovaTheme.colors
    val open = if (account.isSignedOut) intents.signInAgain else intents.switchAccount
    Row(
        Modifier
            .fillMaxWidth()
            .runovaGlass(RoundedCornerShape(RunovaShape.lg + 2.dp))
            .clickable(role = Role.Button) { open(account.id) }
            .semantics { selected = account.isActive }
            .padding(start = 14.dp, end = 8.dp, top = 12.dp, bottom = 12.dp)
            .animateContentSize(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        RunovaAvatar(account.initials, account.tone.toInt(), size = 44.dp, ring = account.isActive)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            RunovaText(account.name, style = RunovaType.title, maxLines = 1)
            RunovaText(account.email, style = RunovaType.small, color = colors.mutedForeground, maxLines = 1)
            if (account.isSignedOut) {
                RunovaBadge("Sign in again", tone = BadgeTone.Warning, modifier = Modifier.padding(top = 4.dp))
            }
        }
        RoundButton(RunovaIcons.SignOut, "Sign out of ${account.email}", onSignOut)
    }
}

@Composable
private fun LockCard(lock: LockState, intents: LockIntents) {
    val colors = RunovaTheme.colors
    Column(Modifier.fillMaxWidth().runovaGlass().padding(14.dp).animateContentSize()) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            RunovaIconTile(RunovaIcons.Fingerprint)
            Column(Modifier.weight(1f)) {
                RunovaText("App lock", style = RunovaType.labelStrong)
                RunovaText(
                    "Asks for your fingerprint, face or screen lock after a minute away.",
                    style = RunovaType.small,
                    color = colors.mutedForeground,
                )
            }
            RunovaToggle(lock.isOn, intents.turn, "App lock")
        }
        if (lock.problem != null) {
            Spacer(Modifier.height(10.dp))
            RunovaText(lock.problem, style = RunovaType.small, color = colors.destructive)
        }
    }
}
