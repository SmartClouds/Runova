import Foundation

/// What somebody shared from another app, on its way from the share extension to the app.
struct SharedLetter: Equatable {
    struct File: Equatable {
        let url: URL
        let name: String
        let contentType: String
    }

    var text = ""
    var files: [File] = []
}

/// A folder both the app and its share extension have. Each letter is a folder of its own in it, which
/// counts from the moment its description is there. That is written last.
struct SharedInbox {
    private struct Description: Codable {
        struct File: Codable {
            let name: String
            let contentType: String
        }

        let text: String
        let files: [File]
    }

    /// The address that tells the app to look.
    static let address = "com.runovahq.mail://shared"
    private static let description = "letter.json"

    let folder: URL

    /// Nil when the app was built without the group, as a test is.
    static func ofTheGroup() -> SharedInbox? {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "RunovaAppGroup") as? String else { return nil }
        return FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
            .map { SharedInbox(folder: $0.appendingPathComponent("shared", isDirectory: true)) }
    }

    /// A folder for one letter. What is put in it is called by its number: `0`, `1` and so on.
    func start() throws -> URL {
        let one = folder.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: one, withIntermediateDirectories: true)
        return one
    }

    static func place(_ index: Int, in letter: URL) -> URL { letter.appendingPathComponent(String(index)) }

    func finish(_ letter: URL, text: String, files: [(name: String, contentType: String)]) throws {
        let said = Description(text: text, files: files.map { .init(name: $0.name, contentType: $0.contentType) })
        try JSONEncoder().encode(said).write(to: letter.appendingPathComponent(Self.description), options: .atomic)
    }

    /// Every letter that is whole, the oldest first. Each is given once: its files are the caller's now.
    func take() -> [SharedLetter] {
        letters().compactMap { letter in
            let description = letter.appendingPathComponent(Self.description)
            guard let data = try? Data(contentsOf: description),
                let said = try? JSONDecoder().decode(Description.self, from: data),
                (try? FileManager.default.removeItem(at: description)) != nil
            else { return nil }
            var shared = SharedLetter(text: said.text)
            for (index, file) in said.files.enumerated() {
                let url = Self.place(index, in: letter)
                guard FileManager.default.fileExists(atPath: url.path) else { continue }
                // A name is only a name, whatever the other app put in it.
                let name = file.name.split(separator: "/").last.map(String.init) ?? "file"
                shared.files.append(.init(url: url, name: name, contentType: file.contentType))
            }
            return shared
        }
    }

    /// Throws away what is older than a day, also what never became whole.
    func tidy(now: Date = Date()) {
        for letter in letters() where now.timeIntervalSince(Self.age(letter)) > 24 * 60 * 60 {
            try? FileManager.default.removeItem(at: letter)
        }
    }

    private func letters() -> [URL] {
        let all = try? FileManager.default.contentsOfDirectory(
            at: folder, includingPropertiesForKeys: [.creationDateKey, .contentModificationDateKey])
        return (all ?? []).sorted { Self.age($0) < Self.age($1) }
    }

    private static func age(_ letter: URL) -> Date {
        (try? letter.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .distantPast
    }
}
