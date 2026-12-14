import SwiftUI

struct RulesPage: View {
    let account: AccountView
    let box: MailboxView
    let onBack: () -> Void

    @StateObject private var rules = Remote<[Rule]>()
    @StateObject private var asking = Asking()
    @State private var open: Rule?
    @State private var doomed: Rule?
    @Environment(\.core) private var core

    private static let new = Rule(
        id: "", name: "", fromContains: nil, toContains: nil, subjectContains: nil, hasAttachment: nil,
        moveToFolderId: nil, addLabelId: nil, markRead: false, star: false)

    var body: some View {
        ZStack {
            Page(
                title: "Rules", subtitle: account.email, onBack: onBack,
                trailing: { RoundButton(icon: RunovaIcons.add, label: "New rule") { open = Self.new } }
            ) {
                Problem(text: asking.problem)
                Loaded(remote: rules, read: { try await core.rules(account: account.id) }) { all in
                    if all.isEmpty {
                        RunovaEmptyState(
                            icon: RunovaIcons.filter, title: "No rules yet",
                            detail: "Let invoices go to a folder of their own, or star what a customer writes.")
                    } else {
                        Panel { ForEach(all, id: \.id) { row($0) } }
                    }
                }
                Hint(text: "They sort new mail when it comes in. Spam is left alone.")
            }
            .accessibilityHidden(open != nil)
            if let rule = open {
                Pushed(onBack: { open = nil }) {
                    RulePage(account: account.id, start: rule, box: box, onBack: { open = nil }) {
                        open = nil
                        rules.again()
                    }
                }
                .zIndex(1)
            }
        }
        .animation(.easeOut(duration: 0.26), value: open?.id)
        .mailDialog(
            about: $doomed, title: { "Delete the rule \($0.name)?" }, detail: { _ in "Mail it sorted stays where it is." },
            action: "Delete"
        ) { rule in
            asking.ask {
                try await core.deleteRule(account: account.id, id: rule.id)
                rules.again()
            }
        }
    }

    private func row(_ rule: Rule) -> some View {
        ControlRow(rule.name, inWords(rule, in: box), icon: RunovaIcons.filter, onOpen: { open = rule }) {
            RoundButton(icon: RunovaIcons.trash, label: "Delete \(rule.name)", isPlain: true) { doomed = rule }
        }
    }
}

private struct RulePage: View {
    let account: String
    let box: MailboxView
    let onBack: () -> Void
    let onSaved: () -> Void

    @State private var rule: Rule
    @StateObject private var asking = Asking()
    @Environment(\.core) private var core

    init(account: String, start: Rule, box: MailboxView, onBack: @escaping () -> Void, onSaved: @escaping () -> Void) {
        self.account = account
        self.box = box
        self.onBack = onBack
        self.onSaved = onSaved
        _rule = State(initialValue: start)
    }

    private func text(_ part: WritableKeyPath<Rule, String?>) -> Binding<String> {
        Binding(get: { rule[keyPath: part] ?? "" }, set: { rule[keyPath: part] = $0 })
    }

    /// Also a folder the rule names that is not there to choose any more.
    private var folders: [(value: String?, name: String)] {
        var all: [(value: String?, name: String)] = [(nil, "Leave it in the inbox")]
        for place in targets(in: box) { all.append((place.moveTo, place.title)) }
        if let id = rule.moveToFolderId, !all.contains(where: { $0.value == id }) {
            all.append((id, folderName(id, in: box)))
        }
        return all
    }

    private var labels: [(value: String?, name: String)] {
        var all: [(value: String?, name: String)] = [(nil, "None")]
        for label in box.labels { all.append((label.id, label.name)) }
        return all
    }

    private func save() {
        asking.ask {
            try await core.saveRule(account: account, rule: rule)
            onSaved()
        }
    }

    var body: some View {
        Page(title: rule.id.isEmpty ? "New rule" : "Change the rule", onBack: onBack) {
            Panel { PanelBody { Named(name: "Name", value: $rule.name, example: "Invoices") } }
            conditions
            Hint(text: "Everything you fill in has to fit. What you leave empty does not matter.")
            Panel(title: "Then move it to") {
                PanelBody { Choices(items: folders, chosen: rule.moveToFolderId) { rule.moveToFolderId = $0 } }
            }
            if !box.labels.isEmpty {
                Panel(title: "And give it the label") {
                    PanelBody { Choices(items: labels, chosen: rule.addLabelId) { rule.addLabelId = $0 } }
                }
            }
            Panel {
                ControlRow("Mark it as read", icon: RunovaIcons.envelopeOpen) {
                    RunovaToggle(isOn: rule.markRead, label: "Mark it as read") { rule.markRead = $0 }
                }
                ControlRow("Star it", icon: RunovaIcons.star) {
                    RunovaToggle(isOn: rule.star, label: "Star it") { rule.star = $0 }
                }
            }
            Problem(text: asking.problem)
            SaveButton(asking: asking, isReady: !rule.name.isBlank, onSave: save)
        }
    }

    private var conditions: some View {
        Panel(title: "If a letter") {
            PanelBody {
                Named(
                    name: "From has", value: text(\.fromContains), example: "billing@example.org", keyboard: .emailAddress)
                Named(name: "To has", value: text(\.toContains), example: "office@example.com", keyboard: .emailAddress)
                Named(name: "Subject has", value: text(\.subjectContains), example: "Invoice")
                Choices(
                    items: [(nil, "With or without files"), (true, "With files"), (false, "Without files")],
                    chosen: rule.hasAttachment
                ) { rule.hasAttachment = $0 }
            }
        }
    }
}
