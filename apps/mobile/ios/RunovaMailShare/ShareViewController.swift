import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// Takes what another app shares, and leaves it where Runova Mail makes a letter of it. It knows no
/// password and opens no mail.
@objc(ShareViewController)
final class ShareViewController: UIViewController {
    private let state = ShareState()

    override func viewDidLoad() {
        super.viewDidLoad()
        let page = UIHostingController(rootView: SharePage(state: state) { [weak self] in self?.finish() })
        addChild(page)
        page.view.frame = view.bounds
        page.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(page.view)
        page.didMove(toParent: self)
        Task { await take() }
    }

    private func take() async {
        let items = (extensionContext?.inputItems as? [NSExtensionItem]) ?? []
        guard let inbox = SharedInbox.ofTheGroup(), let letter = try? inbox.start() else { return state.fail() }
        var reader = ShareReader(letter: letter)
        for item in items {
            for provider in item.attachments ?? [] { await reader.read(provider) }
        }
        guard !reader.isEmpty, (try? inbox.finish(letter, text: reader.text, files: reader.files)) != nil else {
            try? FileManager.default.removeItem(at: letter)
            return state.fail()
        }
        state.step = .done(files: reader.files.count, missed: reader.missed)
    }

    private func finish() { extensionContext?.completeRequest(returningItems: nil) }
}

/// Reads one thing after the other: a page as its address, words as words, and the rest as files.
private struct ShareReader {
    let letter: URL
    private(set) var words: [String] = []
    private(set) var files: [(name: String, contentType: String)] = []
    private(set) var missed = 0

    init(letter: URL) {
        self.letter = letter
    }

    var text: String { words.joined(separator: "\n") }
    var isEmpty: Bool { words.isEmpty && files.isEmpty }

    mutating func read(_ item: NSItemProvider) async {
        let types = item.registeredTypeIdentifiers.compactMap { UTType($0) }
        let isFile = item.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier)
        if !isFile, types.contains(where: { $0.conforms(to: .url) }), let address = await Self.address(item) {
            words.append(address)
        } else if !isFile, item.suggestedName == nil, types.contains(where: { $0.conforms(to: .plainText) }),
            let said = await Self.said(item)
        {
            words.append(said)
        } else if let type = types.first(where: { $0.conforms(to: .data) && !$0.conforms(to: .url) }),
            let name = await Self.copy(item, type, to: SharedInbox.place(files.count, in: letter))
        {
            files.append((name, type.preferredMIMEType ?? "application/octet-stream"))
        } else {
            missed += 1
        }
    }

    private static func address(_ item: NSItemProvider) async -> String? {
        await withCheckedContinuation { done in
            _ = item.loadObject(ofClass: URL.self) { url, _ in done.resume(returning: url?.absoluteString) }
        }
    }

    private static func said(_ item: NSItemProvider) async -> String? {
        await withCheckedContinuation { done in
            _ = item.loadObject(ofClass: String.self) { text, _ in done.resume(returning: text) }
        }
    }

    /// Copies it without reading it into memory, of which an extension has little.
    private static func copy(_ item: NSItemProvider, _ type: UTType, to place: URL) async -> String? {
        await withCheckedContinuation { done in
            item.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, _ in
                guard let url, (try? FileManager.default.copyItem(at: url, to: place)) != nil else {
                    return done.resume(returning: nil)
                }
                let name = item.suggestedName ?? url.deletingPathExtension().lastPathComponent
                let ending = url.pathExtension.isEmpty ? type.preferredFilenameExtension ?? "" : url.pathExtension
                done.resume(returning: ending.isEmpty || name.hasSuffix(".\(ending)") ? name : "\(name).\(ending)")
            }
        }
    }
}

@MainActor
private final class ShareState: ObservableObject {
    enum Step: Equatable {
        case reading, failed
        case done(files: Int, missed: Int)
    }

    @Published var step = Step.reading

    func fail() { step = .failed }
}

private struct SharePage: View {
    @ObservedObject var state: ShareState
    let onDone: () -> Void

    @Environment(\.colorScheme) private var scheme

    private var words: (icon: String, title: String, detail: String) {
        switch state.step {
        case .reading: return ("tray.and.arrow.down", "One moment…", "It is on its way to Runova Mail.")
        case .failed: return ("exclamationmark.triangle", "It could not be shared", "Runova Mail can not read this.")
        case .done(_, let missed):
            let some = missed == 0 ? "" : " Some of it could not be read."
            return ("envelope.badge", "Your message is ready", "Open Runova Mail to write it and send it.\(some)")
        }
    }

    var body: some View {
        let palette = scheme == .dark ? RunovaTokens.dark : RunovaTokens.light
        VStack(spacing: 14) {
            Spacer()
            Image(systemName: words.icon).font(.system(size: 40)).foregroundColor(palette.primary).accessibilityHidden(true)
            Text(words.title).font(.title3.weight(.semibold)).foregroundColor(palette.foreground)
            Text(words.detail).font(.subheadline).foregroundColor(palette.mutedForeground).multilineTextAlignment(.center)
            Spacer()
            Button(action: onDone) {
                Text(state.step == .reading ? "Cancel" : "Done")
                    .font(.headline)
                    .foregroundColor(palette.primaryForeground)
                    .frame(maxWidth: 420, minHeight: 50)
                    .background(Capsule().fill(palette.primary))
            }
            .buttonStyle(.plain)
        }
        .padding(28)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(palette.card.ignoresSafeArea())
        .animation(.easeOut(duration: 0.2), value: state.step)
    }
}
