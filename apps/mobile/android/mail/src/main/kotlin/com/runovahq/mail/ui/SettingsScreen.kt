package com.runovahq.mail.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.RunovaAvatar
import com.runovahq.app.design.RunovaChip
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaText
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaToggle
import com.runovahq.app.design.RunovaType
import uniffi.runova_mail.MailView

internal const val SETTINGS = "settings"
internal const val ACCOUNTS = "accounts"
private const val PROFILE = "$SETTINGS/account"
private const val SECURITY = "$SETTINGS/security"
private const val ADDRESSES = "$SETTINGS/addresses"
private const val SORTING = "$SETTINGS/folders"
private const val SENDERS = "$SETTINGS/senders"
private const val RULES = "$SETTINGS/rules"
private const val READING = "$SETTINGS/reading"
private const val NOTIFICATIONS = "$SETTINGS/notifications"

/** How deep in the settings a page is. Nothing open is 0. */
internal fun depthOf(page: String?): Int = if (page == null) 0 else page.count { it == '/' } + 1

/** The page [name] leads to. [onOpen] goes to another one, or with null back to the mail. */
@Composable
internal fun SettingsPage(name: String, view: MailView, lock: LockState, version: String, onOpen: (String?) -> Unit) {
    val back = { onOpen(name.substringBeforeLast('/', "").ifEmpty { null }) }
    val account = view.accounts.firstOrNull { it.isActive } ?: return
    val box = view.mailbox ?: return
    when (name) {
        ACCOUNTS, "$SETTINGS/$ACCOUNTS" -> AccountsScreen(view.accounts, back)
        PROFILE -> ProfilePage(account, back)
        SECURITY -> SecurityPage(account, back)
        ADDRESSES -> AddressesPage(account, back)
        SORTING -> SortingPage(account, box, back)
        SENDERS -> SendersPage(account, back)
        RULES -> RulesPage(account, box, back)
        READING -> ReadingPage(view, back)
        NOTIFICATIONS -> NotificationsPage(view.push, lock, back)
        else -> Overview(view, lock, version, back, onOpen)
    }
}

@Composable
private fun Overview(view: MailView, lock: LockState, version: String, onBack: () -> Unit, onOpen: (String) -> Unit) {
    val phone = LocalPhone.current
    val account = view.accounts.first { it.isActive }
    Page("Settings", onBack) {
        Group {
            SettingRow(
                account.name,
                account.email,
                lead = { RunovaAvatar(account.initials, account.tone.toInt(), size = 44.dp, ring = true) },
                onClick = { onOpen("$SETTINGS/$ACCOUNTS") },
            )
        }
        Group("This account") {
            SettingRow("Name and space", "How others see you, and how full your mailbox is", RunovaIcons.Account) { onOpen(PROFILE) }
            SettingRow("Password and devices", "Two-factor sign-in, and where you are signed in", RunovaIcons.Shield) { onOpen(SECURITY) }
            SettingRow("Addresses and signatures", "What is under the letters you write", RunovaIcons.Signature) { onOpen(ADDRESSES) }
            SettingRow("Folders and labels", "Make, rename and delete them", RunovaIcons.Folder) { onOpen(SORTING) }
            SettingRow("Senders", "Who is blocked, and who you trust", RunovaIcons.Ban) { onOpen(SENDERS) }
            SettingRow("Rules", "Sort new mail when it comes in", RunovaIcons.Filter) { onOpen(RULES) }
        }
        Group("This phone") {
            SettingRow("Notifications", pushLine(view.push, phone.mayNotify), RunovaIcons.Notifications) { onOpen(NOTIFICATIONS) }
            val undo = view.preferences.undoSeconds
            SettingRow(
                "Reading and sending",
                if (undo == 0u) "Letters go out at once" else "$undo seconds to take a letter back",
                RunovaIcons.Sliders,
            ) { onOpen(READING) }
            SettingRow(
                "App lock",
                "Asks for your fingerprint, face or screen lock after a minute away",
                RunovaIcons.Fingerprint,
                trailing = { RunovaToggle(lock.isOn, phone::turnLock, "App lock") },
            )
            if (lock.problem != null) GroupBody { Problem(lock.problem) }
        }
        RunovaText(
            "Runova Mail $version",
            Modifier.fillMaxWidth(),
            style = RunovaType.small,
            color = RunovaTheme.colors.mutedForeground,
            align = TextAlign.Center,
        )
    }
}

private val UNDO = listOf(0u to "None", 5u to "5 seconds", 10u to "10 seconds", 20u to "20 seconds", 30u to "30 seconds", 60u to "1 minute")

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ReadingPage(view: MailView, onBack: () -> Unit) {
    val core = LocalCore.current
    val set = view.preferences
    Page("Reading and sending", onBack, "For every account on this phone") {
        Group("Time to undo") {
            GroupBody {
                RunovaText(
                    "How long a letter waits after you press Send, so you can take it back.",
                    style = RunovaType.small,
                    color = RunovaTheme.colors.mutedForeground,
                )
                Choices(UNDO, set.undoSeconds, core::setUndoSeconds)
            }
        }
        Group("Pictures from the internet") {
            SettingRow(
                "Always load them",
                "It tells the sender that you read the letter, when, and from where.",
                RunovaIcons.Image,
                trailing = { RunovaToggle(set.loadsPictures, core::setLoadsPictures, "Always load pictures") },
            )
            if (!set.loadsPictures && set.picturesFrom.isNotEmpty()) {
                GroupLine()
                GroupBody {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        RunovaText("Always loaded from", style = RunovaType.small, color = RunovaTheme.colors.mutedForeground)
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            for (sender in set.picturesFrom) {
                                RunovaChip(
                                    sender,
                                    { core.setPicturesFrom(sender, false) },
                                    Modifier.semantics { contentDescription = "Ask again for $sender" },
                                    icon = RunovaIcons.Close,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}
