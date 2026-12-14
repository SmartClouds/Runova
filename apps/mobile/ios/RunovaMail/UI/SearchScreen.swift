import SwiftUI

/// Searching while somebody types: what is on the phone at once, and the rest from the server.
struct SearchScreen: View {
    let search: SearchView
    let openThread: String?

    @State private var typed: String
    @FocusState private var isTyping: Bool
    @Environment(\.core) private var core
    @Environment(\.palette) private var palette

    init(search: SearchView, openThread: String?) {
        self.search = search
        self.openThread = openThread
        _typed = State(initialValue: search.text)
    }

    /// Every change is told, also one that goes back to what the core said last: it may be a word further.
    private func ask(_ text: String) {
        guard text != typed else { return }
        typed = text
        core.search(text: text)
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 4) {
                RoundButton(icon: RunovaIcons.back, label: "Back") { core.closeSearch() }
                field
            }
            .padding(.leading, 6)
            .padding(.trailing, 12)
            .frame(height: 56)
            RunovaIsland {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(Operators.all.filter { !typed.contains($0.1) }, id: \.1) { name, operation in
                            RunovaChip(text: name) {
                                ask(Operators.add(operation, to: typed))
                                isTyping = true
                            }
                        }
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 10)
                }
                .fixedSize(horizontal: false, vertical: true)
                results
            }
            .padding(.bottom, 6)
        }
        // Not when somebody comes back from a conversation they found.
        .onAppear { if search.text.isEmpty { isTyping = true } }
        // Somebody's mail was asked for from elsewhere while this is open.
        .onChange(of: search.text) { text in if text.hasPrefix("from:") && typed.isEmpty { typed = text } }
    }

    private var field: some View {
        HStack(spacing: 10) {
            RunovaIcon(glyph: RunovaIcons.search, size: 14, color: palette.mutedForeground)
            ZStack(alignment: .leading) {
                if typed.isEmpty { RunovaText("Search your mail", color: palette.mutedForeground, maxLines: 1) }
                TextField("", text: Binding(get: { typed }, set: { ask($0) }))
                    .focused($isTyping)
                    .font(RunovaType.body.font)
                    .foregroundColor(palette.foreground)
                    .tint(palette.primary)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .submitLabel(.search)
                    .accessibilityLabel("Search your mail")
            }
            if !typed.isEmpty {
                RoundButton(icon: RunovaIcons.close, label: "Clear", isPlain: true) {
                    ask("")
                    isTyping = true
                }
            }
        }
        .padding(.leading, 16)
        .frame(height: 44)
        .background(Capsule().fill(palette.foreground.opacity(0.05)))
        .overlay(Capsule().strokeBorder(palette.foreground.opacity(0.08), lineWidth: 1))
    }

    @ViewBuilder private var results: some View {
        if !search.rows.isEmpty {
            found
        } else if search.text.isBlank {
            RunovaEmptyState(
                icon: RunovaIcons.search, title: "Find a message",
                detail: "By a word in it, by who sent it, or by what it has.")
        } else if search.isSearching {
            RowSkeletons(count: 5)
        } else {
            RunovaEmptyState(
                icon: RunovaIcons.search, title: "Nothing found",
                detail: search.isPhoneOnly
                    ? "Your mail server could not be asked, so this is only about what is on your phone."
                    : "Try fewer words.")
        }
    }

    private var found: some View {
        List {
            ForEach(Array(search.rows.enumerated()), id: \.element.ref) { index, row in
                MailRow(row: row, isOpen: row.thread == openThread) {
                    if let draft = row.draft {
                        core.editDraft(account: row.account, draft: draft)
                    } else {
                        core.openThread(at: row.ref)
                    }
                }
                .onAppear { if search.hasMore && index >= search.rows.count - 5 { core.loadMore() } }
            }
            state
                .listRowInsets(EdgeInsets())
                .listRowSeparator(.hidden)
                .listRowBackground(Color.clear)
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .scrollDismissesKeyboard(.immediately)
        .environment(\.defaultMinListRowHeight, 1)
        .animation(.easeOut(duration: 0.2), value: search.rows.map(\.ref))
    }

    private var said: String {
        if search.isSearching { return "Looking on your mail server as well…" }
        return search.isPhoneOnly ? "Your mail server could not be asked. This is what is on your phone." : ""
    }

    private var state: some View {
        HStack(spacing: 10) {
            if search.isSearching { Spinner(size: 14) }
            RunovaText(said, style: RunovaType.small, color: palette.mutedForeground)
        }
        .frame(maxWidth: .infinity)
        .padding(16)
    }
}
