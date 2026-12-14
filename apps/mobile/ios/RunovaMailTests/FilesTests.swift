import XCTest

@testable import RunovaMail

/// What comes from another app, and what goes to one.
final class FilesTests: XCTestCase {
    private var folder = URL(fileURLWithPath: "/")

    override func setUpWithError() throws {
        folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    override func tearDown() { try? FileManager.default.removeItem(at: folder) }

    private func share(_ inbox: SharedInbox, _ text: String, _ files: [(String, String, String)] = []) throws -> URL {
        let letter = try inbox.start()
        for (index, file) in files.enumerated() {
            try Data(file.2.utf8).write(to: SharedInbox.place(index, in: letter))
        }
        try inbox.finish(letter, text: text, files: files.map { ($0.0, $0.1) })
        return letter
    }

    private func age(_ url: URL, _ seconds: TimeInterval) throws {
        try FileManager.default.setAttributes(
            [.modificationDate: Date().addingTimeInterval(-seconds)], ofItemAtPath: url.path)
    }

    func testWhatIsSharedIsTakenOnceAndInOrder() throws {
        let inbox = SharedInbox(folder: folder.appendingPathComponent("shared"))
        XCTAssertEqual(inbox.take(), [])
        let first = try share(inbox, "https://example.org", [("plan.pdf", "application/pdf", "one")])
        try age(first, 60)
        _ = try share(inbox, "second")

        let taken = inbox.take()

        XCTAssertEqual(taken.map(\.text), ["https://example.org", "second"])
        XCTAssertEqual(taken[0].files.map(\.name), ["plan.pdf"])
        XCTAssertEqual(taken[0].files.map(\.contentType), ["application/pdf"])
        XCTAssertEqual(try String(contentsOf: taken[0].files[0].url, encoding: .utf8), "one")
        XCTAssertEqual(inbox.take(), [])
    }

    func testWhatIsStillOnItsWayWaits() throws {
        let inbox = SharedInbox(folder: folder)
        let letter = try inbox.start()
        try Data("half".utf8).write(to: SharedInbox.place(0, in: letter))
        XCTAssertEqual(inbox.take(), [])
        try inbox.finish(letter, text: "", files: [("half.txt", "text/plain")])
        XCTAssertEqual(inbox.take().count, 1)
    }

    func testANameLeadsNowhereElse() throws {
        let inbox = SharedInbox(folder: folder)
        _ = try share(inbox, "", [("../../secrets.txt", "text/plain", "x"), ("///", "text/plain", "y")])
        XCTAssertEqual(inbox.take()[0].files.map(\.name), ["secrets.txt", "file"])
    }

    func testAFileThatIsNotThereIsLeftOut() throws {
        let inbox = SharedInbox(folder: folder)
        try inbox.finish(try inbox.start(), text: "words", files: [("gone.txt", "text/plain")])
        XCTAssertEqual(inbox.take(), [SharedLetter(text: "words")])
    }

    func testSharedLettersGoAfterADay() throws {
        let inbox = SharedInbox(folder: folder)
        let (old, new) = (try share(inbox, "old"), try share(inbox, "new"))
        try age(old, 25 * 60 * 60)
        inbox.tidy()
        XCTAssertFalse(FileManager.default.fileExists(atPath: old.path))
        XCTAssertTrue(FileManager.default.fileExists(atPath: new.path))
    }

    func testACopyIsLentAndNotTheMailItself() throws {
        let copies = Copies(folder: folder.appendingPathComponent("copies"))
        let file = folder.appendingPathComponent("blob")
        try Data("rules".utf8).write(to: file)

        let copy = try copies.copy(file, as: "../House rules.pdf")
        try Data("changed".utf8).write(to: copy)

        XCTAssertEqual(copy.lastPathComponent, "House rules.pdf")
        XCTAssertTrue(copy.path.hasPrefix(copies.folder.path))
        XCTAssertEqual(try String(contentsOf: file, encoding: .utf8), "rules")
        // The same name twice is two files.
        XCTAssertNotEqual(try copies.copy(file, as: "House rules.pdf"), copy)
    }

    func testNamesAreOnlyNames() {
        XCTAssertEqual(["", "/", ".", "..", "a/..", "a/b.txt", "b.txt"].map(Copies.safe), ["file", "file", "file", "file", "file", "b.txt", "b.txt"])
    }

    func testCopiesGoAfterADay() throws {
        let copies = Copies(folder: folder)
        let (old, new) = (try copies.place(for: "a"), try copies.place(for: "b"))
        try age(old.deletingLastPathComponent(), 25 * 60 * 60)
        copies.tidy()
        XCTAssertFalse(FileManager.default.fileExists(atPath: old.deletingLastPathComponent().path))
        XCTAssertTrue(FileManager.default.fileExists(atPath: new.deletingLastPathComponent().path))
    }
}
