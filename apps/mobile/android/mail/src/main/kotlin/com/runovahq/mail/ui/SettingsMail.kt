package com.runovahq.mail.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import com.runovahq.app.design.BadgeTone
import com.runovahq.app.design.RunovaButton
import com.runovahq.app.design.RunovaEmptyState
import com.runovahq.app.design.RunovaIcons
import com.runovahq.app.design.RunovaTheme
import com.runovahq.app.design.RunovaToggle
import uniffi.runova_mail.AccountView
import uniffi.runova_mail.IdentityView
import uniffi.runova_mail.LabelView
import uniffi.runova_mail.MailboxView
import uniffi.runova_mail.PlaceKind
import uniffi.runova_mail.PlaceView

/** The addresses somebody writes from, each with the signature under its letters. */
@Composable
internal fun AddressesPage(account: AccountView, onBack: () -> Unit) {
    val core = LocalCore.current
    val all = rememberRemote(account.id) { core.identities(account.id) }
    var open by remember { mutableStateOf<String?>(null) }
    val shown = all.value?.firstOrNull { it.id == open }
    if (shown != null) {
        AddressPage(account, shown, { open = null }) {
            all.value = it
            open = null
        }
        return
    }
    Page("Addresses and signatures", onBack, account.email) {
        Loaded(all) { identities ->
            if (identities.isEmpty()) {
                RunovaEmptyState(RunovaIcons.At, "No address yet", "Somebody who runs your mail server can give you one.")
            } else {
                Group {
                    for (one in identities) {
                        SettingRow(
                            one.address,
                            listOfNotNull(one.name.ifEmpty { null }, "used for new letters".takeIf { one.isDefault })
                                .joinToString(", "),
                            RunovaIcons.At,
                        ) { open = one.id }
                    }
                }
            }
        }
    }
}

@Composable
private fun AddressPage(account: AccountView, identity: IdentityView, onBack: () -> Unit, onSaved: (List<IdentityView>) -> Unit) {
    val core = LocalCore.current
    val colors = RunovaTheme.colors
    var name by remember { mutableStateOf(identity.name) }
    var signature by remember { mutableStateOf(identity.signature) }
    var keepsRest by remember { mutableStateOf(true) }
    var isDefault by remember { mutableStateOf(identity.isDefault) }
    val handle = remember { EditorHandle() }
    val asking = rememberAsking()
    Page(identity.address, onBack) {
        Group("Name") { GroupBody { Named("Others see it next to this address", name, { name = it }, "Sam Reed") } }
        Group("Signature") {
            GroupBody {
                val shape = RoundedCornerShape(14.dp)
                Column(
                    Modifier.fillMaxWidth().clip(shape).background(colors.foreground.copy(alpha = 0.04f))
                        .border(1.dp, colors.foreground.copy(alpha = 0.08f), shape),
                ) {
                    RichEditor(identity.signature, 0u, handle, "Best regards…", Modifier.padding(14.dp)) { signature = it }
                    EditorBar(handle)
                }
            }
            if (identity.hasKept) {
                SettingRow(
                    "Keep the rest of it",
                    "It also has something this phone can only show in a letter, such as a picture or a table.",
                    trailing = { RunovaToggle(keepsRest, { keepsRest = it }, "Keep the rest of the signature") },
                )
            }
        }
        // The one that is used is changed by choosing another one.
        if (!identity.isDefault) {
            Group {
                SettingRow(
                    "Use it for new letters",
                    trailing = { RunovaToggle(isDefault, { isDefault = it }, "Use it for new letters") },
                )
            }
        }
        Problem(asking.problem)
        SaveButton(asking, isReady = true, onSave = {
            asking.ask { onSaved(core.setIdentity(account.id, identity.id, name, signature, keepsRest, isDefault)) }
        })
    }
}

/** Something to delete, with what is asked first. */
private class Doomed(val title: String, val detail: String, val delete: suspend () -> Unit)

@Composable
internal fun SortingPage(account: AccountView, box: MailboxView, onBack: () -> Unit) {
    val core = LocalCore.current
    var folder by remember { mutableStateOf<FolderWish?>(null) }
    var label by remember { mutableStateOf<LabelWish?>(null) }
    var doomed by remember { mutableStateOf<Doomed?>(null) }
    val asking = rememberAsking()
    Page("Folders and labels", onBack, account.email) {
        Problem(asking.problem)
        Group("Folders") {
            for (place in box.places.filter { it.kind == PlaceKind.FOLDER }) {
                val id = place.moveTo ?: continue
                FolderRow(
                    place,
                    onAdd = { folder = FolderWish(account.id, parent = id) },
                    onRename = { folder = FolderWish(account.id, id, place.title) },
                ) {
                    doomed = Doomed("Delete the folder ${place.title}?", "Its mail, and that of the folders in it, goes to the trash.") {
                        core.deleteFolder(account.id, id)
                    }
                }
            }
            GroupBody {
                RunovaButton("New folder", { folder = FolderWish(account.id) }, Modifier.fillMaxWidth(), NEW, icon = RunovaIcons.Add)
            }
        }
        Group("Labels") {
            for (one in box.labels) {
                LabelRow(one, { label = LabelWish(account.id, one.id, one.name, one.color) }) {
                    doomed = Doomed("Delete the label ${one.name}?", "It is taken off its mail. The mail stays where it is.") {
                        core.deleteLabel(account.id, one.id)
                    }
                }
            }
            GroupBody {
                RunovaButton("New label", { label = LabelWish(account.id) }, Modifier.fillMaxWidth(), NEW, icon = RunovaIcons.Add)
            }
        }
    }
    FolderForm(folder) { folder = null }
    LabelForm(label) { label = null }
    MailDialog(doomed, { it.title }, { it.detail }, "Delete", { doomed = null }) { asking.ask(it.delete) }
}

private val NEW = com.runovahq.app.design.ButtonKind.Tint

@Composable
private fun FolderRow(place: PlaceView, onAdd: () -> Unit, onRename: () -> Unit, onDelete: () -> Unit) {
    val isInside = place.depth > 0u
    Box(Modifier.padding(start = 20.dp * place.depth.toInt())) {
        SettingRow(place.title, icon = RunovaIcons.Folder, trailing = {
            Row {
                // A folder in a folder is as deep as it goes.
                if (!isInside) RoundButton(RunovaIcons.Add, "New folder in ${place.title}", isPlain = true, onClick = onAdd)
                RoundButton(RunovaIcons.Edit, "Rename ${place.title}", isPlain = true, onClick = onRename)
                RoundButton(RunovaIcons.Trash, "Delete ${place.title}", isPlain = true, onClick = onDelete)
            }
        })
    }
}

@Composable
private fun LabelRow(label: LabelView, onChange: () -> Unit, onDelete: () -> Unit) {
    SettingRow(
        label.name,
        lead = { Box(Modifier.size(36.dp), contentAlignment = Alignment.Center) { LabelDot(label.color, 14.dp) } },
        trailing = {
            Row {
                RoundButton(RunovaIcons.Edit, "Change ${label.name}", isPlain = true, onClick = onChange)
                RoundButton(RunovaIcons.Trash, "Delete ${label.name}", isPlain = true, onClick = onDelete)
            }
        },
    )
}

@Composable
internal fun SendersPage(account: AccountView, onBack: () -> Unit) {
    val core = LocalCore.current
    val senders = rememberRemote(account.id) { core.senders(account.id) }
    var typed by remember { mutableStateOf("") }
    var isAllowed by remember { mutableStateOf(false) }
    val adding = rememberAsking()
    val removing = rememberAsking()
    val add = {
        if (typed.isNotBlank()) adding.ask {
            core.saveSender(account.id, typed, isAllowed)
            typed = ""
            senders.again()
        }
    }
    Page("Senders", onBack, account.email) {
        Hint("Mail from a blocked sender goes to spam. Mail from a trusted one does not, unless somebody forges their address.")
        Group("Add a sender") {
            GroupBody {
                Named("An address, or a domain for everybody there", typed, { typed = it }, "example.org", onDone = add)
                Choices(listOf(false to "Block", true to "Trust"), isAllowed) { isAllowed = it }
                Problem(adding.problem)
                SaveButton(adding, typed.isNotBlank(), add, "Add")
            }
        }
        Loaded(senders) { all ->
            if (all.isEmpty()) {
                RunovaEmptyState(RunovaIcons.Ban, "Nobody is on the list", "You can also block somebody from their picture in a letter.")
            } else {
                Group("On the list") {
                    for (one in all) {
                        SettingRow(
                            one.sender,
                            if (one.allow) "Trusted" else "Blocked",
                            if (one.allow) RunovaIcons.Success else RunovaIcons.Ban,
                            if (one.allow) BadgeTone.Success else BadgeTone.Danger,
                            trailing = {
                                RoundButton(RunovaIcons.Trash, "Take ${one.sender} off the list", isPlain = true) {
                                    removing.ask {
                                        core.deleteSender(account.id, one.id)
                                        senders.again()
                                    }
                                }
                            },
                        )
                    }
                }
            }
        }
        Problem(removing.problem)
    }
}
