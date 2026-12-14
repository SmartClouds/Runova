package com.runovahq.mail.ui

import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.clickable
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
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.BadgeTone
import com.runovahq.app.design.RunovaAvatar
import com.runovahq.app.design.RunovaBadge
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaShape
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import com.runovahq.app.design.runovaGlass
import uniffi.runova_mail.AccountView

@Composable
internal fun AccountsScreen(accounts: List<AccountView>, onBack: () -> Unit) {
    val core = LocalCore.current
    var leaving by remember { mutableStateOf<AccountView?>(null) }
    Page("Accounts", onBack, trailing = { RoundButton(RunovaIcons.Add, "Add an account") { core.startSignIn() } }) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            for (account in accounts) AccountCard(account) { leaving = account }
        }
    }
    MailDialog(
        leaving,
        title = { "Sign out of ${it.email}?" },
        detail = { "Its mail is taken off this phone. It stays on ${it.server}." },
        action = "Sign out",
        onDismiss = { leaving = null },
        onConfirm = { core.signOut(it.id) },
    )
}

@Composable
private fun AccountCard(account: AccountView, onSignOut: () -> Unit) {
    val core = LocalCore.current
    val colors = RunovaTheme.colors
    Row(
        Modifier
            .fillMaxWidth()
            .runovaGlass(RoundedCornerShape(RunovaShape.lg + 2.dp))
            .clickable(role = Role.Button) {
                if (account.isSignedOut) core.signInAgain(account.id) else core.switchAccount(account.id)
            }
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
        RoundButton(RunovaIcons.SignOut, "Sign out of ${account.email}", onClick = onSignOut)
    }
}
