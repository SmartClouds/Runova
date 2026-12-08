package com.runovahq.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.BadgeTone
import com.runovahq.app.design.ChipTone
import com.runovahq.app.design.RunovaBadge
import com.runovahq.app.design.RunovaCard
import com.runovahq.app.design.RunovaChip
import com.runovahq.app.design.RunovaIcon
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaListRow
import com.runovahq.app.design.RunovaScreen
import com.runovahq.app.design.RunovaSectionTitle
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaType
import uniffi.runova_ffi.SshAddressView
import uniffi.runova_ffi.SshBlockView
import uniffi.runova_ffi.SshGuardScreen
import uniffi.runova_ffi.SshSignInView
import uniffi.runova_ffi.SshTileView

/** What the SSH sign-ins screen asks the core for (T031); it lists recent sign-ins too (T033). */
data class SshIntents(
    val open: () -> Unit = {},
    val close: () -> Unit = {},
    val block: (String) -> Unit = {},
    val unblock: (Long) -> Unit = {},
)

/** The SSH sign-ins screen over the server, or false when it is not open. */
@Composable
internal fun SshOverlay(ssh: SshGuardScreen?, error: String?, intents: SshIntents): Boolean {
    ssh ?: return false
    RunovaScreen("SSH sign-ins", subtitle = ssh.serverName, onBack = intents.close) {
        when {
            ssh.loading -> LoadingRows()
            ssh.problem != null -> ErrorText(ssh.problem!!, Modifier.padding(16.dp))
            else -> LazyColumn(
                Modifier.weight(1f),
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                error?.let { item(key = "error") { ErrorText(it) } }
                ssh.passwordsWarning?.let { item(key = "warning") { WarningCard(it) } }
                item(key = "h/signins") { RunovaSectionTitle("Recent sign-ins") }
                ssh.signInsEmpty?.let { item(key = "s/none") { Muted(it) } }
                itemsIndexed(ssh.signIns, key = { index, _ -> "s/$index" }) { _, signIn -> SignInCard(signIn) }
                items(ssh.notices, key = { "n/$it" }) { Muted(it) }
                item(key = "tiles") { Tiles(ssh.tiles) }
                item(key = "h/addresses") { RunovaSectionTitle("Addresses that guessed") }
                ssh.empty?.let { item(key = "a/none") { Muted(it) } }
                items(ssh.addresses, key = { "a/${it.address}" }) { AddressCard(it, intents) }
                if (ssh.users.isNotEmpty()) {
                    item(key = "users") { Users(ssh) }
                }
                item(key = "h/blocked") { RunovaSectionTitle("Blocked from SSH") }
                ssh.blocksEmpty?.let { item(key = "b/none") { Muted(it) } }
                items(ssh.blocks, key = { "b/${it.id}" }) { BlockCard(it, intents) }
            }
        }
    }
    return true
}

@Composable
private fun Muted(text: String, modifier: Modifier = Modifier) {
    RunovaText(text, modifier, RunovaType.small, RunovaTheme.colors.mutedForeground)
}

@Composable
private fun WarningCard(text: String) {
    RunovaCard(Modifier.fillMaxWidth()) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            RunovaIcon(RunovaIcons.Warning, size = 14.dp, color = RunovaTheme.colors.warning)
            RunovaText(text, style = RunovaType.small)
        }
    }
}

@Composable
private fun Tiles(tiles: List<SshTileView>) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            tiles.take(2).forEach { Tile(it, Modifier.weight(1f)) }
        }
        tiles.drop(2).forEach { Tile(it, Modifier.fillMaxWidth()) }
    }
}

@Composable
private fun Tile(tile: SshTileView, modifier: Modifier) {
    val spoken = "${tile.label} ${tile.value} ${tile.detail}"
    RunovaCard(modifier.semantics(mergeDescendants = true) { contentDescription = spoken }, padding = PaddingValues(12.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Muted(tile.label)
            RunovaText(tile.value, style = RunovaType.heading)
            Muted(tile.detail)
        }
    }
}

/** One sign-in sshd accepted (T033); one from a new place carries a warning badge. */
@Composable
private fun SignInCard(signIn: SshSignInView) {
    RunovaCard(Modifier.fillMaxWidth()) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    RunovaText(signIn.user, style = RunovaType.mono, maxLines = 1)
                    RunovaText(
                        listOfNotNull(signIn.flag, signIn.address).joinToString(" "),
                        style = RunovaType.labelStrong,
                        maxLines = 1,
                    )
                }
                Muted(signIn.detail)
            }
            signIn.mark?.let { RunovaBadge(it, if (signIn.newPlace) BadgeTone.Warning else BadgeTone.Neutral) }
        }
    }
}

@Composable
private fun AddressCard(address: SshAddressView, intents: SshIntents) {
    RunovaCard(Modifier.fillMaxWidth()) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                RunovaText(address.address, style = RunovaType.labelStrong, maxLines = 1)
                RunovaText(address.countLabel, style = RunovaType.small)
                Muted(address.detail)
            }
            val blocked = address.blockedLabel
            when {
                blocked != null -> RunovaText(blocked, style = RunovaType.caption, color = RunovaTheme.colors.success)
                address.canBlock -> RunovaChip(
                    "Block",
                    { intents.block(address.address) },
                    Modifier.semantics { contentDescription = "Block ${address.address}" },
                    icon = RunovaIcons.Shield,
                    tone = ChipTone.Danger,
                )
            }
        }
    }
}

@Composable
private fun Users(ssh: SshGuardScreen) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        RunovaSectionTitle("User names tried")
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            ssh.users.forEach { user ->
                RunovaCard(padding = PaddingValues(horizontal = 10.dp, vertical = 6.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        RunovaText(user.userName, style = RunovaType.mono)
                        Muted(user.countLabel)
                    }
                }
            }
        }
    }
}

@Composable
private fun BlockCard(block: SshBlockView, intents: SshIntents) {
    RunovaCard(Modifier.fillMaxWidth()) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                RunovaText(block.address, style = RunovaType.labelStrong)
                if (block.reason.isNotEmpty()) RunovaText(block.reason, style = RunovaType.small)
                Muted(block.detail)
            }
            if (block.canUnblock) {
                RunovaChip(
                    "Unblock",
                    { intents.unblock(block.id) },
                    Modifier.semantics { contentDescription = "Unblock ${block.address}" },
                )
            }
        }
    }
}

/** The row under a server that opens its SSH sign-ins. */
@Composable
internal fun SshEntry(onOpen: () -> Unit) {
    Column {
        RunovaSectionTitle("Security", Modifier.padding(top = 14.dp, bottom = 4.dp))
        RunovaListRow(
            title = "SSH sign-in attempts",
            detail = "Wrong passwords and blocks",
            icon = RunovaIcons.Key,
            onClick = onOpen,
        )
    }
}
