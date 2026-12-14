import SwiftUI

/// Who one of the fields for people has, and what is being typed into it.
@MainActor
final class PeopleState: ObservableObject {
    @Published private(set) var people: [PersonView]
    @Published private(set) var typed = ""

    private let onChange: ([PersonInput]) -> Void
    private let read: (String) -> [PersonView]
    private let isAddress: (String) -> Bool

    init(
        _ people: [PersonView], read: @escaping (String) -> [PersonView] = { readPeople(text: $0) },
        isAddress: @escaping (String) -> Bool = { isMailAddress(text: $0) }, onChange: @escaping ([PersonInput]) -> Void
    ) {
        self.people = people
        self.read = read
        self.isAddress = isAddress
        self.onChange = onChange
    }

    /// A comma, a semicolon or a new line ends an address, also in what somebody pasted.
    func type(_ text: String) {
        guard text != typed else { return }
        if text.contains(where: { $0 == "," || $0 == ";" || $0.isNewline }) { add(text) } else { typed = text }
        // Nobody has a space after a whole address, so that ends it too.
        if typed.hasSuffix(" ") && isAddress(typed.trimmingCharacters(in: .whitespaces)) { commit() }
    }

    private func add(_ text: String) {
        typed = ""
        let new = read(text).filter { one in !people.contains { $0.address == one.address } }
        if !new.isEmpty { change(people + new) }
    }

    func add(_ person: PersonView) {
        typed = ""
        if !people.contains(where: { $0.address == person.address }) { change(people + [person]) }
    }

    /// Takes what was typed as it is, so nobody is forgotten when Send is pressed.
    func commit() {
        if !typed.isBlank { add(typed) }
    }

    func remove(_ person: PersonView) { change(people.filter { $0.address != person.address }) }

    /// Erasing in an empty field takes the last one out.
    func erase() {
        if typed.isEmpty, let last = people.last { remove(last) }
    }

    private func change(_ next: [PersonView]) {
        people = next
        onChange(next.map { PersonInput(name: $0.name == $0.address ? nil : $0.name, address: $0.address) })
    }
}

/// A field for people: those that are in it as chips, and somebody the phone knows while typing.
struct PeopleField<Trailing: View>: View {
    let title: String
    @ObservedObject var state: PeopleState
    let isFocused: Bool
    let onFocus: (Bool) -> Void
    let onNext: () -> Void
    @ViewBuilder let trailing: () -> Trailing

    @State private var found: [PersonView] = []
    @Environment(\.core) private var core
    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .top, spacing: 0) {
                RunovaText(title, color: palette.mutedForeground, maxLines: 1)
                    .frame(width: 44, alignment: .leading)
                    .padding(.top, 14)
                    .accessibilityHidden(true)
                Flow(spacing: 6, lineSpacing: 6) {
                    ForEach(state.people, id: \.address) { person in
                        PersonChip(person: person) { state.remove(person) }
                    }
                    AddressField(title: title, state: state, isFocused: isFocused, onFocus: onFocus, onNext: onNext)
                        .frame(height: 32)
                        .fillsLine(atLeast: 120)
                }
                .padding(.vertical, 8)
                .contentShape(Rectangle())
                .onTapGesture { onFocus(true) }
                trailing()
            }
            .padding(.leading, 16)
            if isFocused && !found.isEmpty {
                ForEach(found.prefix(5), id: \.address) { person in
                    Suggestion(person: person) {
                        state.add(person)
                        found = []
                    }
                }
                .padding(.horizontal, 10)
                .padding(.bottom, 4)
                .transition(.opacity)
            }
        }
        .animation(.easeOut(duration: 0.16), value: state.people)
        .animation(.easeOut(duration: 0.16), value: found)
        .task(id: state.typed) { await suggest(state.typed.trimmingCharacters(in: .whitespaces)) }
    }

    private func suggest(_ words: String) async {
        guard !words.isEmpty else {
            found = []
            return
        }
        // Not for every letter of somebody who types fast.
        try? await Task.sleep(nanoseconds: 80_000_000)
        guard !Task.isCancelled else { return }
        let known = (try? await core.suggest(words: words)) ?? []
        guard !Task.isCancelled else { return }
        found = known.filter { one in !state.people.contains { $0.address == one.address } }
    }
}

extension PeopleField where Trailing == EmptyView {
    init(
        title: String, state: PeopleState, isFocused: Bool, onFocus: @escaping (Bool) -> Void, onNext: @escaping () -> Void
    ) {
        self.init(title: title, state: state, isFocused: isFocused, onFocus: onFocus, onNext: onNext) { EmptyView() }
    }
}

/// A field that says when somebody erases in it while it is empty. SwiftUI's own does not.
private struct AddressField: UIViewRepresentable {
    let title: String
    let state: PeopleState
    let isFocused: Bool
    let onFocus: (Bool) -> Void
    let onNext: () -> Void

    @Environment(\.palette) private var palette

    final class Field: UITextField {
        var onErase: () -> Void = {}

        override func deleteBackward() {
            if text?.isEmpty != false { onErase() }
            super.deleteBackward()
        }
    }

    @MainActor
    final class Coordinator: NSObject, UITextFieldDelegate {
        var parent: AddressField

        init(_ parent: AddressField) {
            self.parent = parent
        }

        @objc func typed(_ field: UITextField) {
            parent.state.type(field.text ?? "")
            // An address that is whole went to the chips.
            if field.text != parent.state.typed { field.text = parent.state.typed }
        }

        func textFieldDidBeginEditing(_ field: UITextField) { parent.onFocus(true) }

        func textFieldDidEndEditing(_ field: UITextField) {
            parent.state.commit()
            parent.onFocus(false)
        }

        func textFieldShouldReturn(_ field: UITextField) -> Bool {
            if parent.state.typed.isBlank { parent.onNext() } else { parent.state.commit() }
            return false
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> Field {
        let field = Field()
        field.delegate = context.coordinator
        field.addTarget(context.coordinator, action: #selector(Coordinator.typed(_:)), for: .editingChanged)
        field.font = RunovaType.body.uiFont
        field.keyboardType = .emailAddress
        field.textContentType = .emailAddress
        field.autocapitalizationType = .none
        field.autocorrectionType = .no
        field.returnKeyType = .next
        field.accessibilityLabel = title
        field.setContentHuggingPriority(.defaultLow, for: .horizontal)
        field.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        return field
    }

    func updateUIView(_ field: Field, context: Context) {
        context.coordinator.parent = self
        field.onErase = { [state] in state.erase() }
        field.textColor = UIColor(palette.foreground)
        field.tintColor = UIColor(palette.primary)
        if field.text != state.typed { field.text = state.typed }
        guard isFocused && !field.isFirstResponder else { return }
        // It is not in a window yet while SwiftUI makes it.
        DispatchQueue.main.async { field.becomeFirstResponder() }
    }
}

private struct PersonChip: View {
    let person: PersonView
    let onRemove: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        let isGood = isMailAddress(text: person.address)
        let ink = isGood ? palette.foreground : palette.destructive
        Button(action: onRemove) {
            HStack(spacing: 7) {
                if isGood { RunovaAvatar(initials: person.initials, tone: Int(person.tone), size: 24) }
                RunovaText(person.name, style: RunovaType.label, color: ink, maxLines: 1)
                RunovaIcon(glyph: RunovaIcons.close, size: 10, color: ink.opacity(0.6))
            }
            .padding(.leading, isGood ? 4 : 12)
            .padding(.trailing, 10)
            .frame(height: 32)
            .background(Capsule().fill(isGood ? palette.foreground.opacity(0.08) : palette.destructive.opacity(0.14)))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Remove \(person.address)")
    }
}

private struct Suggestion: View {
    let person: PersonView
    let action: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                RunovaAvatar(initials: person.initials, tone: Int(person.tone), size: 32)
                VStack(alignment: .leading, spacing: 0) {
                    RunovaText(person.name, style: RunovaType.label, maxLines: 1)
                    if person.name != person.address {
                        RunovaText(person.address, style: RunovaType.small, color: palette.mutedForeground, maxLines: 1)
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 8)
            .frame(minHeight: 48)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}
