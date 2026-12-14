import AVFoundation
import AuthenticationServices
import PhotosUI
import QuickLook
import UIKit
import UniformTypeIdentifiers
import UserNotifications

/// The phone's own pickers, viewers and sharing.
@MainActor
final class MailPhone: NSObject, Phone {
    /// Where a link may lead. The last one is how a key gets into an authenticator app.
    private static let schemes = ["http", "https", "otpauth"]

    private let core: any MailCoreProtocol
    private let lock: AppLock
    private let copies: Copies
    private var browser: ASWebAuthenticationSession?
    /// What the viewer shows. It asks for it whenever it likes.
    private var looked: URL?

    init(core: any MailCoreProtocol, lock: AppLock, copies: Copies = Copies()) {
        self.core = core
        self.lock = lock
        self.copies = copies
    }

    func unlock() { lock.askToUnlock() }

    func turnLock(_ isOn: Bool) { lock.askToTurn(on: isOn) }

    func openLink(_ address: String) {
        guard let url = URL(string: address.trimmingCharacters(in: .whitespacesAndNewlines)),
            Self.schemes.contains(url.scheme?.lowercased() ?? "")
        else { return say("This link can not be opened.") }
        UIApplication.shared.open(url) { [weak self] isOpen in
            if !isOpen { self?.say("No app on this phone opens this.") }
        }
    }

    func copy(_ text: String, isSecret: Bool) {
        let options: [UIPasteboard.OptionsKey: Any] =
            isSecret ? [.localOnly: true, .expirationDate: Date().addingTimeInterval(2 * 60)] : [:]
        UIPasteboard.general.setItems([[UTType.utf8PlainText.identifier: text]], options: options)
        UINotificationFeedbackGenerator().notificationOccurred(.success)
    }

    // Notifications

    func mayNotify() async -> Bool {
        let status = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
        return status != .denied && status != .notDetermined
    }

    func askToNotify() async -> Bool {
        (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .badge, .sound])) ?? false
    }

    func openNotificationSettings() {
        if let url = URL(string: UIApplication.openNotificationSettingsURLString) { UIApplication.shared.open(url) }
    }

    func signInToRunova(_ link: String) {
        guard let url = URL(string: link) else { return }
        let session = ASWebAuthenticationSession(url: url, callbackURLScheme: "com.runovahq.mail") { [weak self] callback, _ in
            // Nil when somebody closed the page.
            guard let callback else { return }
            Task { @MainActor in self?.core.pushCallback(url: callback.absoluteString) }
        }
        session.presentationContextProvider = self
        browser = session
        session.start()
    }

    // Files of a letter

    func open(_ file: FileOnPhone) {
        lend(file) { url in
            guard QLPreviewController.canPreview(url as NSURL) else { return self.offer(url) }
            self.looked = url
            let viewer = QLPreviewController()
            viewer.dataSource = self
            self.show(viewer)
        }
    }

    func share(_ file: FileOnPhone) { lend(file) { self.offer($0) } }

    func save(_ file: FileOnPhone) {
        lend(file) { self.show(UIDocumentPickerViewController(forExporting: [$0], asCopy: true)) }
    }

    private func offer(_ url: URL) {
        show(UIActivityViewController(activityItems: [url], applicationActivities: nil))
    }

    private func lend(_ file: FileOnPhone, _ then: @escaping @MainActor (URL) -> Void) {
        let copies = self.copies
        Task {
            let copy = await Task.detached { try? copies.copy(URL(fileURLWithPath: file.path), as: file.name) }.value
            if let copy { then(copy) } else { say("There is no room left on this phone.") }
        }
    }

    // Files for a letter

    func pickFiles() {
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.item], asCopy: true)
        picker.allowsMultipleSelection = true
        picker.delegate = self
        show(picker)
    }

    func pickPhotos() {
        var settings = PHPickerConfiguration()
        settings.selectionLimit = 0
        // What everybody can open, whatever the phone keeps it as.
        settings.preferredAssetRepresentationMode = .compatible
        let picker = PHPickerViewController(configuration: settings)
        picker.delegate = self
        show(picker)
    }

    func takePhoto() {
        guard UIImagePickerController.isSourceTypeAvailable(.camera) else { return say("This phone has no camera.") }
        guard ![.denied, .restricted].contains(AVCaptureDevice.authorizationStatus(for: .video)) else {
            return say("Runova Mail may not use the camera. You can allow it in the Settings app.")
        }
        let camera = UIImagePickerController()
        camera.sourceType = .camera
        camera.delegate = self
        show(camera)
    }

    /// Puts files that another app shared into the letter that is open.
    func attach(_ files: [SharedLetter.File]) {
        for file in files { core.attach(path: file.url.path, name: file.name, contentType: file.contentType) }
    }

    fileprivate func attach(_ picked: [Copies.Picked?]) {
        for one in picked {
            if let one {
                core.attach(path: one.path, name: one.name, contentType: one.contentType)
            } else {
                say("One of the files could not be read.")
            }
        }
    }

    // Showing things

    private var front: UIViewController? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let scene = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
        var front = scene?.keyWindow?.rootViewController
        while let next = front?.presentedViewController, !next.isBeingDismissed { front = next }
        return front
    }

    private func show(_ controller: UIViewController) {
        guard let front else { return }
        // On an iPad some of these are bubbles, which have to point at something.
        controller.popoverPresentationController?.sourceView = front.view
        controller.popoverPresentationController?.sourceRect = CGRect(
            x: front.view.bounds.midX, y: front.view.bounds.midY, width: 0, height: 0)
        controller.popoverPresentationController?.permittedArrowDirections = []
        front.present(controller, animated: true)
    }

    private func say(_ text: String) {
        let alert = UIAlertController(title: nil, message: text, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        show(alert)
    }
}

extension MailPhone: ASWebAuthenticationPresentationContextProviding {
    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        front?.view.window ?? ASPresentationAnchor()
    }
}

extension MailPhone: QLPreviewControllerDataSource {
    func numberOfPreviewItems(in controller: QLPreviewController) -> Int { looked == nil ? 0 : 1 }

    func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> any QLPreviewItem {
        (looked ?? copies.folder) as NSURL
    }
}

extension MailPhone: UIDocumentPickerDelegate {
    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        let copies = self.copies
        Task {
            // The picker's copies go away with the app's last look at them.
            let picked = await Task.detached {
                urls.map { url -> Copies.Picked? in
                    let type = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType
                    return (try? copies.copy(url, as: url.lastPathComponent)).map {
                        Copies.Picked(
                            path: $0.path, name: url.lastPathComponent, contentType: type ?? "application/octet-stream")
                    }
                }
            }.value
            attach(picked)
        }
    }
}

extension MailPhone: PHPickerViewControllerDelegate {
    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        Task {
            // One after the other, so they are in the letter as they were picked.
            for result in results { attach([await Self.read(result.itemProvider, copies)]) }
        }
    }

    private nonisolated static func read(_ item: NSItemProvider, _ copies: Copies) async -> Copies.Picked? {
        let types = item.registeredTypeIdentifiers.compactMap { UTType($0) }
        guard let type = types.first(where: { $0.conforms(to: .image) || $0.conforms(to: .movie) }) else { return nil }
        let name = item.suggestedName ?? (type.conforms(to: .image) ? "Photo" : "Video")
        return await withCheckedContinuation { done in
            item.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, _ in
                // The file is gone as soon as this returns.
                guard let url else { return done.resume(returning: nil) }
                let ending = url.pathExtension.isEmpty ? type.preferredFilenameExtension ?? "" : url.pathExtension
                let whole = ending.isEmpty || name.hasSuffix(".\(ending)") ? name : "\(name).\(ending)"
                let copy = try? copies.copy(url, as: whole)
                done.resume(
                    returning: copy.map {
                        Copies.Picked(
                            path: $0.path, name: whole, contentType: type.preferredMIMEType ?? "application/octet-stream")
                    })
            }
        }
    }
}

extension MailPhone: UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    func imagePickerController(
        _ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
    ) {
        picker.dismiss(animated: true)
        guard let photo = info[.originalImage] as? UIImage else { return attach([nil]) }
        let copies = self.copies
        Task {
            let picked = await Task.detached { () -> Copies.Picked? in
                guard let data = photo.jpegData(compressionQuality: 0.85), let place = try? copies.place(for: "Photo.jpg"),
                    (try? data.write(to: place)) != nil
                else { return nil }
                return Copies.Picked(path: place.path, name: "Photo.jpg", contentType: "image/jpeg")
            }.value
            attach([picked])
        }
    }

    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { picker.dismiss(animated: true) }
}
