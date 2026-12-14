package com.runovahq.mail.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import com.runovahq.app.design.RunovaEmptyState
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaToggle
import uniffi.runova_mail.AccountView
import uniffi.runova_mail.MailboxView
import uniffi.runova_mail.PlaceKind
import uniffi.runova_mail.Rule

private val NEW = Rule("", "", null, null, null, null, null, null, markRead = false, star = false)

/** Where a rule can put mail. A sender is blocked to send theirs to spam, and the inbox is where it is. */
private fun targetsOf(box: MailboxView) = box.places.filter { it.moveTo != null && it.kind != PlaceKind.INBOX }

private fun folderOf(id: String, box: MailboxView): String =
    // The one folder a rule can name that nothing is moved to by hand.
    targetsOf(box).firstOrNull { it.moveTo == id }?.title ?: "the trash"

/** "If from has "kim" and it has files: move to Trips, mark as read." */
internal fun inWords(rule: Rule, box: MailboxView): String {
    val conditions = listOfNotNull(
        rule.fromContains?.let { "from has \"$it\"" },
        rule.toContains?.let { "to has \"$it\"" },
        rule.subjectContains?.let { "subject has \"$it\"" },
        rule.hasAttachment?.let { if (it) "it has files" else "it has no files" },
    )
    val actions = listOfNotNull(
        rule.moveToFolderId?.let { "move to ${folderOf(it, box)}" },
        rule.addLabelId?.let { id -> box.labels.firstOrNull { it.id == id } }?.let { "label ${it.name}" },
        "mark as read".takeIf { rule.markRead },
        "star".takeIf { rule.star },
    )
    return "If ${conditions.joinToString(" and ")}: ${actions.joinToString(", ").ifEmpty { "nothing any more" }}."
}

@Composable
internal fun RulesPage(account: AccountView, box: MailboxView, onBack: () -> Unit) {
    val core = LocalCore.current
    val rules = rememberRemote(account.id) { core.rules(account.id) }
    var open by remember { mutableStateOf<Rule?>(null) }
    var doomed by remember { mutableStateOf<Rule?>(null) }
    val asking = rememberAsking()
    open?.let { rule ->
        RulePage(account.id, rule, box, { open = null }) {
            open = null
            rules.again()
        }
        return
    }
    Page("Rules", onBack, account.email, { RoundButton(RunovaIcons.Add, "New rule") { open = NEW } }) {
        Problem(asking.problem)
        Loaded(rules) { all ->
            if (all.isEmpty()) {
                RunovaEmptyState(RunovaIcons.Filter, "No rules yet", "Let invoices go to a folder of their own, or star what a customer writes.")
            } else {
                Group {
                    for (rule in all) {
                        SettingRow(rule.name, inWords(rule, box), RunovaIcons.Filter, onClick = { open = rule }, trailing = {
                            RoundButton(RunovaIcons.Trash, "Delete ${rule.name}", isPlain = true) { doomed = rule }
                        })
                    }
                }
            }
        }
        Hint("They sort new mail when it comes in. Spam is left alone.")
    }
    MailDialog(
        doomed,
        title = { "Delete the rule ${it.name}?" },
        detail = { "Mail it sorted stays where it is." },
        action = "Delete",
        onDismiss = { doomed = null },
    ) { rule ->
        asking.ask {
            core.deleteRule(account.id, rule.id)
            rules.again()
        }
    }
}

@Composable
private fun RulePage(account: String, start: Rule, box: MailboxView, onBack: () -> Unit, onSaved: () -> Unit) {
    val core = LocalCore.current
    var rule by remember { mutableStateOf(start) }
    val asking = rememberAsking()
    Page(if (start.id.isEmpty()) "New rule" else "Change the rule", onBack) {
        Group { GroupBody { Named("Name", rule.name, { rule = rule.copy(name = it) }, "Invoices") } }
        Group("If a letter") {
            GroupBody {
                Named("From has", rule.fromContains.orEmpty(), { rule = rule.copy(fromContains = it) }, "billing@example.org")
                Named("To has", rule.toContains.orEmpty(), { rule = rule.copy(toContains = it) }, "office@example.com")
                Named("Subject has", rule.subjectContains.orEmpty(), { rule = rule.copy(subjectContains = it) }, "Invoice")
                Choices(listOf(null to "With or without files", true to "With files", false to "Without files"), rule.hasAttachment) {
                    rule = rule.copy(hasAttachment = it)
                }
            }
        }
        Hint("Everything you fill in has to fit. What you leave empty does not matter.")
        Group("Then move it to") {
            GroupBody {
                val known = targetsOf(box).map { it.moveTo to it.title }
                val other = rule.moveToFolderId?.takeIf { id -> known.none { it.first == id } }
                val all = listOf(null to "Leave it in the inbox") + known + listOfNotNull(other?.let { it to folderOf(it, box) })
                Choices(all, rule.moveToFolderId) { rule = rule.copy(moveToFolderId = it) }
            }
        }
        if (box.labels.isNotEmpty()) {
            Group("And give it the label") {
                GroupBody {
                    Choices(listOf(null to "None") + box.labels.map { it.id to it.name }, rule.addLabelId) {
                        rule = rule.copy(addLabelId = it)
                    }
                }
            }
        }
        Group {
            SettingRow("Mark it as read", icon = RunovaIcons.EnvelopeOpen, trailing = {
                RunovaToggle(rule.markRead, { rule = rule.copy(markRead = it) }, "Mark it as read")
            })
            SettingRow("Star it", icon = RunovaIcons.Star, trailing = {
                RunovaToggle(rule.star, { rule = rule.copy(star = it) }, "Star it")
            })
        }
        Problem(asking.problem)
        SaveButton(asking, rule.name.isNotBlank(), {
            asking.ask {
                core.saveRule(account, rule)
                onSaved()
            }
        })
    }
}
