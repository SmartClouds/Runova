import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// As many as the core sends with one message.
private let mostFiles = 10

/// What the box under a terminal can ask for.
struct ComposerIntents {
    /// Sends the message with what is attached and presses Enter.
    var send: (String) -> Void = { _ in }
    var attachFiles: (_ terminal: String, _ urls: [URL]) -> Void = { _, _ in }
    var attachPhotos: (_ terminal: String, _ items: [PhotosPickerItem]) -> Void = { _, _ in }
    var detach: (String) -> Void = { _ in }
    var retry: (String) -> Void = { _ in }
    /// A small picture of a picked file, or nil when it is not a picture. Reads storage.
    var picture: (_ handle: String) -> UIImage? = { _ in nil }
}

/// The box under the terminal: the keys, what is attached, and a field that grows with its text.
struct TerminalComposer<Keys: View>: View {
    let terminal: TerminalView
    @Binding var text: String
    @Binding var wide: Bool
    let intents: ComposerIntents
    @ViewBuilder var keys: () -> Keys

    @State private var attaching = false
    @FocusState private var focused: Bool
    @Environment(\.palette) private var palette

    private func send(_ message: String) {
        guard terminal.hold == nil else { return }
        intents.send(message)
        text = ""
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if attaching {
                PickChips(sessionId: terminal.sessionId, intents: intents) { attaching = false }
                    .padding(.horizontal, 10)
            } else {
                keys()
            }
            Attached(terminal: terminal, intents: intents)
            HStack(alignment: .bottom, spacing: 8) {
                Button {
                    attaching.toggle()
                } label: {
                    RunovaIcon(
                        glyph: attaching ? RunovaIcons.close : RunovaIcons.attach, size: 15,
                        color: attaching ? palette.primary : palette.foreground.opacity(0.85)
                    )
                    .frame(width: 44, height: 44)
                    .background(Circle().fill(palette.foreground.opacity(0.05)))
                    .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(attaching ? "Close attach" : "Attach")
                field
                Button {
                    send(text)
                } label: {
                    RunovaIcon(glyph: RunovaIcons.send, size: 15, color: palette.primaryForeground)
                        .frame(width: 44, height: 44)
                        .background(Circle().fill(palette.primary.opacity(terminal.hold == nil ? 1 : 0.35)))
                        .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .disabled(terminal.hold != nil)
                .accessibilityLabel("Send")
            }
            .padding(.horizontal, 10)
        }
        .padding(.top, 8)
        .padding(.bottom, 10)
        .background(palette.foreground.opacity(0.03))
    }

    private var field: some View {
        let shape = RoundedRectangle(cornerRadius: 22)
        return HStack(alignment: .bottom, spacing: 0) {
            ZStack(alignment: .leading) {
                if text.isEmpty {
                    RunovaText("Type a message", color: palette.mutedForeground.opacity(0.75), maxLines: 1)
                }
                TextField("", text: $text, axis: .vertical)
                    .lineLimit(1...6)
                    .typedAsIs(true)
                    .focused($focused)
                    .font(RunovaType.body.font)
                    .tint(palette.primary)
                    .foregroundColor(palette.foreground)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .submitLabel(.send)
                    .accessibilityLabel("Command")
                    // A field that grows gets the return key as a new line, and here it sends.
                    .onChange(of: text) { [text] now in
                        guard now.count == text.count + 1, now.hasSuffix("\n"), now.dropLast() == text else { return }
                        self.text = text
                        send(text)
                    }
            }
            .padding(.vertical, 11)
            Button {
                wide = true
            } label: {
                // Two chevrons to opposite corners, the usual sign for the whole screen.
                ZStack {
                    RunovaIcon(glyph: RunovaIcons.up, size: 12, color: palette.mutedForeground)
                        .rotationEffect(.degrees(45))
                        .offset(x: 3.5, y: -3.5)
                    RunovaIcon(glyph: RunovaIcons.down, size: 12, color: palette.mutedForeground)
                        .rotationEffect(.degrees(45))
                        .offset(x: -3.5, y: 3.5)
                }
                .frame(width: 40, height: 40)
                .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .padding(.vertical, 2)
            .accessibilityLabel("Open the full-screen editor")
        }
        .padding(.leading, 16)
        .padding(.trailing, 2)
        .frame(minHeight: 44)
        .background(shape.fill(palette.foreground.opacity(0.05)))
        .overlay(
            shape.strokeBorder(focused ? palette.primary.opacity(0.5) : palette.foreground.opacity(0.08), lineWidth: 1))
    }
}

/// The whole screen to write on, for more than a line. Return starts a new line here.
struct TerminalEditor: View {
    let terminal: TerminalView
    @Binding var text: String
    @Binding var wide: Bool
    let error: String?
    let intents: ComposerIntents
    let dismissError: () -> Void

    @FocusState private var focused: Bool
    @Environment(\.palette) private var palette

    private var ready: Bool {
        let blank = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return terminal.hold == nil && (!blank || !terminal.attachments.isEmpty)
    }

    private func send() {
        guard ready else { return }
        intents.send(text)
        text = ""
        wide = false
    }

    var body: some View {
        RunovaScreen(
            title: "Write a message", subtitle: "To \(terminal.title)", onBack: { wide = false },
            trailing: {
                Button {
                    wide = false
                } label: {
                    RunovaIcon(glyph: RunovaIcons.down, size: 15, color: palette.mutedForeground)
                        .frame(width: 40, height: 40)
                        .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Make the editor small again")
                .padding(.trailing, 4)
            }
        ) {
            ZStack(alignment: .topLeading) {
                if text.isEmpty {
                    RunovaText(
                        "What should it do? Take all the room you need.", color: palette.mutedForeground.opacity(0.75))
                }
                TextEditor(text: $text)
                    .font(RunovaType.body.font)
                    .foregroundColor(palette.foreground)
                    .tint(palette.primary)
                    .scrollContentBackground(.hidden)
                    .focused($focused)
                    .typedAsIs(true)
                    .padding(.horizontal, -4)
                    .padding(.vertical, -8)
                    .accessibilityLabel("Message")
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 16)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            if let error { ErrorLine(message: error, onDismiss: dismissError) }
            VStack(alignment: .leading, spacing: 10) {
                Attached(terminal: terminal, intents: intents)
                HStack(spacing: 8) {
                    PickChips(sessionId: terminal.sessionId, intents: intents)
                    Spacer(minLength: 0)
                    RunovaButton(text: "Send", enabled: ready, icon: RunovaIcons.send, action: send)
                }
                .padding(.horizontal, 12)
            }
            .padding(.vertical, 10)
            .background(palette.foreground.opacity(0.03))
        }
        .onAppear { focused = true }
    }
}

private struct PickChips: View {
    let sessionId: String
    let intents: ComposerIntents
    var onPicked: () -> Void = {}

    @State private var choosingFiles = false
    @State private var choosingPhotos = false
    @State private var photos: [PhotosPickerItem] = []

    var body: some View {
        HStack(spacing: 8) {
            RunovaChip(text: "Photos", icon: RunovaIcons.image, tone: .primary) { choosingPhotos = true }
            RunovaChip(text: "Files", icon: RunovaIcons.file, tone: .primary) { choosingFiles = true }
        }
        // JPEG rather than HEIC, which the CLIs can not read.
        .photosPicker(
            isPresented: $choosingPhotos, selection: $photos, maxSelectionCount: mostFiles, matching: .images,
            preferredItemEncoding: .compatible
        )
        .fileImporter(isPresented: $choosingFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            guard case .success(let urls) = result, !urls.isEmpty else { return }
            intents.attachFiles(sessionId, urls)
            onPicked()
        }
        .onChange(of: photos) { items in
            guard !items.isEmpty else { return }
            intents.attachPhotos(sessionId, items)
            photos = []
            onPicked()
        }
    }
}

/// What goes with the message, and under it why the message can not go yet.
private struct Attached: View {
    let terminal: TerminalView
    let intents: ComposerIntents

    @Environment(\.palette) private var palette

    private var failure: String? {
        for file in terminal.attachments {
            if case .failed(let message) = file.state { return message }
        }
        return nil
    }

    var body: some View {
        if !terminal.attachments.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(terminal.attachments, id: \.id) { AttachmentCard(file: $0, intents: intents) }
                    }
                    .padding(.horizontal, 10)
                }
                if let line = failure ?? terminal.hold {
                    RunovaText(
                        line, style: RunovaType.caption,
                        color: failure == nil ? palette.mutedForeground : palette.destructive, maxLines: 2
                    )
                    .padding(.horizontal, 14)
                }
            }
        }
    }
}

private struct AttachmentCard: View {
    let file: MessageFileView
    let intents: ComposerIntents

    @State private var picture: UIImage?
    @Environment(\.palette) private var palette

    private var failed: Bool {
        if case .failed = file.state { return true }
        return false
    }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 14)
        let kind = sendKind(file.name)
        HStack(spacing: 0) {
            Group {
                if let picture {
                    Image(uiImage: picture).resizable().scaledToFill()
                        .frame(width: 40, height: 40)
                        .clipShape(RoundedRectangle(cornerRadius: 9))
                        .accessibilityHidden(true)
                } else {
                    RunovaIconTile(icon: kind.icon, tone: kind.tone, size: 40)
                }
            }
            VStack(alignment: .leading, spacing: 2) {
                RunovaText(file.name, style: RunovaType.smallMedium, maxLines: 1)
                status
            }
            .frame(minWidth: 64, maxWidth: 132, alignment: .leading)
            .padding(.leading, 10)
            if failed {
                iconButton(RunovaIcons.refresh, "Try \(file.name) again", palette.foreground) { intents.retry(file.id) }
            }
            iconButton(RunovaIcons.close, "Remove \(file.name)", palette.mutedForeground) { intents.detach(file.id) }
        }
        .padding(.leading, 8)
        .frame(height: 56)
        .background(shape.fill(palette.foreground.opacity(0.05)))
        .overlay(
            shape.strokeBorder(
                failed ? palette.destructive.opacity(0.45) : palette.foreground.opacity(0.08), lineWidth: 1))
        .task(id: file.handle) {
            guard kind.icon == RunovaIcons.image else { return }
            let (read, handle) = (intents.picture, file.handle)
            picture = await Task.detached { read(handle) }.value
        }
    }

    @ViewBuilder private var status: some View {
        switch file.state {
        case .sending(let percent):
            HStack(spacing: 6) {
                GeometryReader { geometry in
                    ZStack(alignment: .leading) {
                        Capsule().fill(palette.foreground.opacity(0.1))
                        Capsule().fill(palette.primary)
                            .frame(width: geometry.size.width * CGFloat(min(percent, 100)) / 100)
                    }
                }
                .frame(height: 4)
                RunovaText("\(percent)%", style: RunovaType.caption, color: palette.mutedForeground, maxLines: 1)
            }
        case .failed:
            RunovaText("Not sent", style: RunovaType.caption, color: palette.destructive, maxLines: 1)
        case .ready:
            RunovaText(file.sizeLabel, style: RunovaType.caption, color: palette.mutedForeground, maxLines: 1)
        }
    }

    private func iconButton(_ glyph: String, _ name: String, _ color: Color, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            RunovaIcon(glyph: glyph, size: 15, color: color)
                .frame(width: 40, height: 40)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(name)
    }
}
