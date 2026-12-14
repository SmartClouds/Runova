import SwiftUI

/// The addresses somebody writes from, each with the signature under its letters.
struct AddressesPage: View {
    let account: AccountView
    let onBack: () -> Void

    @StateObject private var all = Remote<[IdentityView]>()
    @State private var open: String?
    @Environment(\.core) private var core

    private func detail(_ one: IdentityView) -> String {
        [one.name, one.isDefault ? "used for new letters" : ""].filter { !$0.isEmpty }.joined(separator: ", ")
    }

    var body: some View {
        let shown = all.value?.first { $0.id == open }
        ZStack {
            Page(title: "Addresses and signatures", subtitle: account.email, onBack: onBack) {
                Loaded(remote: all, read: { try await core.identities(account: account.id) }) { identities in
                    if identities.isEmpty {
                        RunovaEmptyState(
                            icon: RunovaIcons.at, title: "No address yet",
                            detail: "Somebody who runs your mail server can give you one.")
                    } else {
                        Panel {
                            ForEach(identities, id: \.id) { one in
                                OpenRow(one.address, detail(one), icon: RunovaIcons.at) { open = one.id }
                            }
                        }
                    }
                }
            }
            .accessibilityHidden(shown != nil)
            if let shown {
                Pushed(onBack: { open = nil }) {
                    AddressPage(account: account.id, identity: shown, onBack: { open = nil }) {
                        all.value = $0
                        open = nil
                    }
                }
                .zIndex(1)
            }
        }
        .animation(.easeOut(duration: 0.26), value: shown?.id)
    }
}

private struct AddressPage: View {
    let account: String
    let identity: IdentityView
    let onBack: () -> Void
    let onSaved: ([IdentityView]) -> Void

    @State private var name: String
    @State private var signature: RichText
    @State private var keepsRest = true
    @State private var isDefault: Bool
    @StateObject private var handle = EditorHandle()
    @StateObject private var asking = Asking()
    @Environment(\.core) private var core
    @Environment(\.palette) private var palette

    init(
        account: String, identity: IdentityView, onBack: @escaping () -> Void, onSaved: @escaping ([IdentityView]) -> Void
    ) {
        self.account = account
        self.identity = identity
        self.onBack = onBack
        self.onSaved = onSaved
        _name = State(initialValue: identity.name)
        _signature = State(initialValue: identity.signature)
        _isDefault = State(initialValue: identity.isDefault)
    }

    private func save() {
        asking.ask {
            onSaved(
                try await core.setIdentity(
                    account: account, id: identity.id, name: name, signature: signature, keepsRest: keepsRest,
                    isDefault: isDefault))
        }
    }

    var body: some View {
        Page(title: identity.address, onBack: onBack) {
            Panel(title: "Name") {
                PanelBody {
                    Named(name: "Others see it next to this address", value: $name, example: "Sam Reed", content: .name)
                }
            }
            Panel(title: "Signature") {
                PanelBody { editor }
                if identity.hasKept {
                    ControlRow(
                        "Keep the rest of it",
                        "It also has something this phone can only show in a letter, such as a picture or a table."
                    ) { RunovaToggle(isOn: keepsRest, label: "Keep the rest of the signature") { keepsRest = $0 } }
                }
            }
            // The one that is used is changed by choosing another one.
            if !identity.isDefault {
                Panel {
                    ControlRow("Use it for new letters") {
                        RunovaToggle(isOn: isDefault, label: "Use it for new letters") { isDefault = $0 }
                    }
                }
            }
            Problem(text: asking.problem)
            SaveButton(asking: asking, isReady: true, onSave: save)
        }
    }

    private var editor: some View {
        let shape = RoundedRectangle(cornerRadius: 14)
        return VStack(spacing: 0) {
            RichEditor(text: identity.signature, revision: 0, handle: handle, placeholder: "Best regards…") {
                signature = $0
            }
            .padding(14)
            EditorBar(handle: handle)
        }
        .background(shape.fill(palette.foreground.opacity(0.04)))
        .overlay(shape.strokeBorder(palette.foreground.opacity(0.08), lineWidth: 1))
    }
}

/// Something to delete, with what is asked first.
private struct Doomed {
    let title: String
    let detail: String
    let delete: Asking.Run
}

struct SortingPage: View {
    let account: AccountView
    let box: MailboxView
    let onBack: () -> Void

    @State private var folder: FolderWish?
    @State private var label: LabelWish?
    @State private var doomed: Doomed?
    @StateObject private var asking = Asking()
    @Environment(\.core) private var core

    var body: some View {
        Page(title: "Folders and labels", subtitle: account.email, onBack: onBack) {
            Problem(text: asking.problem)
            Panel(title: "Folders") {
                ForEach(box.places.filter { $0.kind == .folder }, id: \.id) { place in
                    if let id = place.moveTo { folderRow(place, id) }
                }
                PanelBody {
                    RunovaButton(text: "New folder", kind: .tint, icon: RunovaIcons.add, wide: true) {
                        folder = FolderWish(account: account.id)
                    }
                }
            }
            .folderForm($folder)
            Panel(title: "Labels") {
                ForEach(box.labels, id: \.id) { labelRow($0) }
                PanelBody {
                    RunovaButton(text: "New label", kind: .tint, icon: RunovaIcons.add, wide: true) {
                        label = LabelWish(account: account.id)
                    }
                }
            }
            .labelForm($label)
        }
        .mailDialog(about: $doomed, title: \.title, detail: \.detail, action: "Delete") { asking.ask($0.delete) }
    }

    private func folderRow(_ place: PlaceView, _ id: String) -> some View {
        ControlRow(place.title, icon: RunovaIcons.folder) {
            HStack(spacing: 0) {
                // A folder in a folder is as deep as it goes.
                if place.depth == 0 {
                    RoundButton(icon: RunovaIcons.add, label: "New folder in \(place.title)", isPlain: true) {
                        folder = FolderWish(account: account.id, parent: id)
                    }
                }
                RoundButton(icon: RunovaIcons.edit, label: "Rename \(place.title)", isPlain: true) {
                    folder = FolderWish(account: account.id, id: id, name: place.title)
                }
                RoundButton(icon: RunovaIcons.trash, label: "Delete \(place.title)", isPlain: true) {
                    doomed = Doomed(
                        title: "Delete the folder \(place.title)?",
                        detail: "Its mail, and that of the folders in it, goes to the trash."
                    ) { try await core.deleteFolder(account: account.id, id: id) }
                }
            }
        }
        .padding(.leading, 20 * CGFloat(place.depth))
    }

    private func labelRow(_ one: LabelView) -> some View {
        SettingRow(
            title: one.name, lead: { LabelDot(color: one.color, size: 14).frame(width: 36, height: 36) },
            trailing: {
                HStack(spacing: 0) {
                    RoundButton(icon: RunovaIcons.edit, label: "Change \(one.name)", isPlain: true) {
                        label = LabelWish(account: account.id, id: one.id, name: one.name, color: one.color)
                    }
                    RoundButton(icon: RunovaIcons.trash, label: "Delete \(one.name)", isPlain: true) {
                        doomed = Doomed(
                            title: "Delete the label \(one.name)?",
                            detail: "It is taken off its mail. The mail stays where it is."
                        ) { try await core.deleteLabel(account: account.id, id: one.id) }
                    }
                }
            })
    }
}

struct SendersPage: View {
    let account: AccountView
    let onBack: () -> Void

    @State private var typed = ""
    @State private var isAllowed = false
    @StateObject private var senders = Remote<[Sender]>()
    @StateObject private var adding = Asking()
    @StateObject private var removing = Asking()
    @Environment(\.core) private var core

    private func add() {
        guard !typed.isBlank else { return }
        adding.ask {
            try await core.saveSender(account: account.id, sender: typed, allow: isAllowed)
            typed = ""
            senders.again()
        }
    }

    var body: some View {
        Page(title: "Senders", subtitle: account.email, onBack: onBack) {
            Hint(
                text:
                    "Mail from a blocked sender goes to spam. Mail from a trusted one does not, unless somebody forges their address."
            )
            Panel(title: "Add a sender") {
                PanelBody {
                    Named(
                        name: "An address, or a domain for everybody there", value: $typed, example: "example.org",
                        keyboard: .emailAddress, onDone: add)
                    Choices(items: [(false, "Block"), (true, "Trust")], chosen: isAllowed) { isAllowed = $0 }
                    Problem(text: adding.problem)
                    SaveButton(asking: adding, isReady: !typed.isBlank, text: "Add", onSave: add)
                }
            }
            Loaded(remote: senders, read: { try await core.senders(account: account.id) }) { all in
                if all.isEmpty {
                    RunovaEmptyState(
                        icon: RunovaIcons.ban, title: "Nobody is on the list",
                        detail: "You can also block somebody from their picture in a letter.")
                } else {
                    Panel(title: "On the list") { ForEach(all, id: \.id) { row($0) } }
                }
            }
            Problem(text: removing.problem)
        }
    }

    private func row(_ one: Sender) -> some View {
        ControlRow(
            one.sender, one.allow ? "Trusted" : "Blocked", icon: one.allow ? RunovaIcons.success : RunovaIcons.ban,
            tone: one.allow ? .success : .danger
        ) {
            RoundButton(icon: RunovaIcons.trash, label: "Take \(one.sender) off the list", isPlain: true) {
                removing.ask {
                    try await core.deleteSender(account: account.id, id: one.id)
                    senders.again()
                }
            }
        }
    }
}
