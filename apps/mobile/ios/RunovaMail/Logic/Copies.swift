import Foundation

/// Files on their way: picked for a letter, or lent to another app to look at. They are in a folder the
/// phone may empty, and a day later they are gone anyway.
struct Copies {
    /// A file somebody picked, where the core can read it.
    struct Picked: Equatable {
        let path: String
        let name: String
        let contentType: String
    }

    var folder = FileManager.default.temporaryDirectory.appendingPathComponent("copies", isDirectory: true)

    /// A place of its own for a file, under the name it has. What a name says about folders is left out.
    func place(for name: String) throws -> URL {
        let one = folder.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: one, withIntermediateDirectories: true)
        return one.appendingPathComponent(Self.safe(name))
    }

    static func safe(_ name: String) -> String {
        let last = name.split(whereSeparator: { $0 == "/" || $0 == "\0" }).last.map(String.init) ?? ""
        return last.isEmpty || last == "." || last == ".." ? "file" : last
    }

    /// The mail's own files are lent to nobody: another app gets a copy, and what it writes changes no mail.
    func copy(_ file: URL, as name: String) throws -> URL {
        let place = try self.place(for: name)
        try FileManager.default.copyItem(at: file, to: place)
        return place
    }

    func tidy(now: Date = Date()) {
        let files = FileManager.default
        for one in (try? files.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? [] {
            let made = (try? files.attributesOfItem(atPath: one.path))?[.modificationDate] as? Date ?? .distantPast
            if now.timeIntervalSince(made) > 24 * 60 * 60 { try? files.removeItem(at: one) }
        }
    }
}
