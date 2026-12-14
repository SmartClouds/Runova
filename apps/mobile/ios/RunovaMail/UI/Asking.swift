import SwiftUI

/// Something asked of the server that a screen waits for, and what it said when it refused.
@MainActor
final class Asking: ObservableObject {
    typealias Run = @MainActor () async throws -> Void

    @Published private(set) var isBusy = false
    @Published private(set) var problem: String?
    /// It wants the password once more, which `proofForm` asks for.
    @Published var needsProof = false
    private var again: Run?

    func forget() {
        problem = nil
        needsProof = false
    }

    /// One thing at a time: a second tap while it runs does nothing.
    func ask(_ run: @escaping Run) {
        guard !isBusy else { return }
        isBusy = true
        again = run
        Task {
            do {
                try await run()
                forget()
            } catch let MailError.Refused(text, slug, fields) {
                needsProof = slug == "step-up-required"
                // A field's own words say more than that something is wrong.
                problem = needsProof ? nil : fields.sorted { $0.key < $1.key }.first?.value ?? text
            } catch {
                problem = "Something went wrong. Try it again."
            }
            isBusy = false
        }
    }

    func retry() {
        if let again { ask(again) }
    }
}

/// What went wrong, said by VoiceOver as well.
struct Problem: View {
    let text: String?

    @Environment(\.palette) private var palette

    var body: some View {
        Group {
            if let text {
                HStack(alignment: .top, spacing: 8) {
                    RunovaIcon(glyph: RunovaIcons.warning, size: 13, color: palette.destructive).padding(.top, 2)
                    RunovaText(text, style: RunovaType.label, color: palette.destructive)
                    Spacer(minLength: 0)
                }
                .padding(.vertical, 6)
                .accessibilityElement(children: .combine)
                .transition(.opacity)
            }
        }
        .animation(.easeOut(duration: 0.2), value: text)
        .onChange(of: text) { text in
            if let text { UIAccessibility.post(notification: .announcement, argument: text) }
        }
    }
}

struct FormButtons: View {
    let action: String
    var busy = "Saving…"
    let isBusy: Bool
    let isReady: Bool
    var cancel = "Cancel"
    var cancelKind = ButtonKind.soft
    let onCancel: () -> Void
    let onSave: () -> Void

    var body: some View {
        HStack(spacing: 8) {
            RunovaButton(text: cancel, kind: cancelKind, wide: true, action: onCancel)
            RunovaButton(text: isBusy ? busy : action, enabled: isReady && !isBusy, wide: true, action: onSave)
        }
        .padding(.top, 8)
    }
}

extension String {
    var isBlank: Bool { trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
}

/// A folder to make, or to call something else. `id` is nil for a new one.
struct FolderWish {
    let account: String
    var id: String?
    var name = ""
    var parent: String?
}

struct LabelWish {
    let account: String
    var id = ""
    var name = ""
    var color = "blue"
}

extension View {
    func folderForm(_ wish: Binding<FolderWish?>) -> some View {
        mailForm(about: wish, title: { $0.id == nil ? "New folder" : "Rename the folder" }) {
            FolderForm(wish: $0) { wish.wrappedValue = nil }
        }
    }

    func labelForm(_ wish: Binding<LabelWish?>) -> some View {
        mailForm(about: wish, title: { $0.id.isEmpty ? "New label" : "Change the label" }) {
            LabelForm(wish: $0) { wish.wrappedValue = nil }
        }
    }
}

private struct FolderForm: View {
    let wish: FolderWish
    let onDone: () -> Void

    @State private var name: String
    @StateObject private var asking = Asking()
    @Environment(\.core) private var core

    init(wish: FolderWish, onDone: @escaping () -> Void) {
        self.wish = wish
        self.onDone = onDone
        _name = State(initialValue: wish.name)
    }

    private func save() {
        guard !name.isBlank else { return }
        asking.ask {
            if let id = wish.id {
                try await core.renameFolder(account: wish.account, id: id, name: name)
            } else {
                try await core.addFolder(account: wish.account, name: name, parent: wish.parent)
            }
            onDone()
        }
    }

    var body: some View {
        RunovaTextField(value: $name, placeholder: "Trips", label: "Folder name", startsFocused: true, onDone: save)
        Problem(text: asking.problem)
        FormButtons(
            action: wish.id == nil ? "Make it" : "Save", isBusy: asking.isBusy, isReady: !name.isBlank, onCancel: onDone,
            onSave: save)
    }
}

private struct LabelForm: View {
    let wish: LabelWish
    let onDone: () -> Void

    @State private var name: String
    @State private var color: String
    @StateObject private var asking = Asking()
    @Environment(\.core) private var core

    init(wish: LabelWish, onDone: @escaping () -> Void) {
        self.wish = wish
        self.onDone = onDone
        _name = State(initialValue: wish.name)
        _color = State(initialValue: wish.color)
    }

    private func save() {
        guard !name.isBlank else { return }
        asking.ask {
            try await core.saveLabel(account: wish.account, id: wish.id, name: name, color: color)
            onDone()
        }
    }

    var body: some View {
        RunovaTextField(value: $name, placeholder: "Invoices", label: "Label name", startsFocused: true, onDone: save)
        Flow(spacing: 2, lineSpacing: 2) {
            ForEach(LabelColors.names, id: \.self) { one in
                Button {
                    color = one
                } label: {
                    LabelDot(color: one, size: 22)
                        .frame(width: 32, height: 32)
                        .overlay { if one == color { Circle().strokeBorder(LabelColors.named(one), lineWidth: 2) } }
                        .frame(width: 44, height: 44)
                        .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(one)
                .accessibilityAddTraits(one == color ? .isSelected : [])
            }
        }
        Problem(text: asking.problem)
        FormButtons(
            action: wish.id.isEmpty ? "Make it" : "Save", isBusy: asking.isBusy, isReady: !name.isBlank, onCancel: onDone,
            onSave: save)
    }
}
