import SwiftUI

/// Which sheet is open about the conversations that are meant.
enum SortSheet { case more, move, labels }

extension View {
    /// Everything that can be done to conversations, as one sheet that changes: the ones that are
    /// selected, or the one that is open. `onDone` follows what takes them away from where they are.
    func sortSheets(
        _ open: Binding<SortSheet?>, meant: Meant?, box: MailboxView, can: Can, onDone: @escaping () -> Void = {}
    ) -> some View {
        mailSheet(
            about: open,
            title: { sheet in
                switch sheet {
                case .more: return "What to do"
                case .move: return "Move to"
                case .labels: return "Labels"
                }
            }
        ) { sheet in
            if let meant {
                Sorting(open: open, sheet: sheet, meant: meant, box: box, can: can, onDone: onDone)
            }
        }
    }
}

private struct Sorting: View {
    @Binding var open: SortSheet?
    let sheet: SortSheet
    let meant: Meant
    let box: MailboxView
    let can: Can
    let onDone: () -> Void

    @State private var folder: FolderWish?
    @State private var label: LabelWish?
    @Environment(\.core) private var core

    private func act(_ action: Action, to folder: String? = nil) {
        core.act(action: action, threads: meant.threads, folder: folder, label: nil)
        onDone()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            switch sheet {
            case .more: more
            case .move: move
            case .labels: labels
            }
        }
        .folderForm($folder)
        .labelForm($label)
    }

    @ViewBuilder private var more: some View {
        if can.mark {
            if meant.isUnread {
                SheetRow("Mark as read", RunovaIcons.envelopeOpen) { act(.read) }
            } else {
                SheetRow("Mark as unread", RunovaIcons.envelope) { act(.unread) }
            }
            if meant.isStarred {
                SheetRow("Remove the star", RunovaIcons.star) { act(.unstar) }
            } else {
                SheetRow("Star", RunovaIcons.star) { act(.star) }
            }
        }
        if can.moveAway && meant.isOfOneAccount {
            SheetRow("Move to a folder", RunovaIcons.folder, leaves: false) { open = .move }
        }
        if can.mark && meant.isOfOneAccount {
            SheetRow("Labels", RunovaIcons.tag, leaves: false) { open = .labels }
        }
        if can.notSpam { SheetRow("Not spam", RunovaIcons.inbox) { act(.notSpam) } }
        if can.restore { SheetRow("Put it back", RunovaIcons.undo) { act(.restore) } }
        if can.spam { SheetRow("Report as spam", RunovaIcons.ban, isDanger: true) { act(.spam) } }
    }

    @ViewBuilder private var move: some View {
        ForEach(box.places.filter { $0.moveTo != nil && !$0.isActive }, id: \.id) { place in
            SheetRow(place.title, place.kind.icon, indent: Int(place.depth)) { act(.move, to: place.moveTo) }
        }
        SheetRow("New folder", RunovaIcons.add, leaves: false) { folder = FolderWish(account: meant.account) }
    }

    /// A tap puts the label on all of them, or takes it off, and the sheet stays open for the next one.
    @ViewBuilder private var labels: some View {
        ForEach(box.labels, id: \.id) { one in
            let isOn = meant.labels.contains(one.id)
            SheetRow(text: one.name, isOn: isOn, leaves: false, lead: { LabelDot(color: one.color) }) {
                core.act(action: isOn ? .unlabel : .label, threads: meant.threads, folder: nil, label: one.id)
            }
        }
        SheetRow("New label", RunovaIcons.add, leaves: false) { label = LabelWish(account: meant.account) }
    }
}
