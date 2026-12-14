import XCTest

@testable import RunovaMail

/// Filling in who a letter is for.
@MainActor
final class PeopleTests: XCTestCase {
    private var said: [[PersonInput]] = []

    private func field(_ people: PersonView...) -> PeopleState {
        PeopleState(
            people,
            read: { text in
                text.split(whereSeparator: { ",;\n".contains($0) }).map { $0.trimmingCharacters(in: .whitespaces) }
                    .filter { !$0.isEmpty }
                    .map { PersonView(name: $0, address: $0, initials: "", tone: 0, isMe: false) }
            }, isAddress: { $0.contains("@") && $0.contains(".") }
        ) { self.said.append($0) }
    }

    private func type(_ text: String, into field: PeopleState) {
        for letter in text { field.type(field.typed + String(letter)) }
    }

    func testAnAddressEndsWithACommaASpaceOrWhenSomebodyLeaves() {
        let field = self.field()
        type("kim@example.org,", into: field)
        type("lee@example.org ", into: field)
        type("noor", into: field)
        XCTAssertEqual(field.typed, "noor")
        field.commit()
        XCTAssertEqual(field.people.map(\.address), ["kim@example.org", "lee@example.org", "noor"])
        XCTAssertEqual(field.typed, "")
        XCTAssertEqual(said.last?.map(\.address), ["kim@example.org", "lee@example.org", "noor"])
    }

    func testANameWithASpaceIsStillBeingTyped() {
        let field = self.field()
        type("Kim V", into: field)
        XCTAssertEqual(field.typed, "Kim V")
        XCTAssertEqual(field.people, [])
    }

    func testSeveralPeopleArePasted() {
        let field = self.field(lee)
        field.type("kim@example.org; lee@example.org\nnoor@example.org")
        XCTAssertEqual(field.people.map(\.address), ["lee@example.org", "kim@example.org", "noor@example.org"])
    }

    func testSomebodyIsInItOnce() {
        let field = self.field(lee)
        field.add(lee)
        XCTAssertEqual(field.people, [lee])
        XCTAssertEqual(said, [])
    }

    func testErasingInAnEmptyFieldTakesTheLastOneOut() {
        let field = self.field(noor, lee)
        type("a", into: field)
        field.erase()
        XCTAssertEqual(field.people, [noor, lee])
        field.type("")
        field.erase()
        XCTAssertEqual(field.people, [noor])
        // A name is only said when it is more than the address.
        XCTAssertEqual(said, [[PersonInput(name: "Noor Haddad", address: "noor@example.org")]])
    }
}

/// Waiting for the server, and what it says when it refuses.
@MainActor
final class AskingTests: XCTestCase {
    private func settle(_ asking: Asking) async {
        while asking.isBusy { await Task.yield() }
    }

    private func refusal(_ slug: String, _ fields: [String: String] = [:]) -> MailError {
        .Refused(text: "No.", slug: slug, fields: fields)
    }

    func testARefusalIsSaidAndForgottenAfterIt() async {
        let asking = Asking()
        asking.ask { throw self.refusal("conflict") }
        XCTAssertTrue(asking.isBusy)
        await settle(asking)
        XCTAssertEqual(asking.problem, "No.")
        asking.ask {}
        await settle(asking)
        XCTAssertNil(asking.problem)
    }

    func testAFieldsOwnWordsComeFirst() async {
        let asking = Asking()
        asking.ask { throw self.refusal("validation-failed", ["name": "It is taken."]) }
        await settle(asking)
        XCTAssertEqual(asking.problem, "It is taken.")
    }

    func testItAsksForThePasswordAndGoesOn() async {
        let asking = Asking()
        var tries = 0
        asking.ask {
            tries += 1
            if tries == 1 { throw self.refusal("step-up-required") }
        }
        await settle(asking)
        XCTAssertTrue(asking.needsProof)
        XCTAssertNil(asking.problem)
        asking.retry()
        await settle(asking)
        XCTAssertFalse(asking.needsProof)
        XCTAssertEqual(tries, 2)
    }

    func testNothingIsAskedTwiceAtOnce() async {
        let asking = Asking()
        var runs = 0
        asking.ask { runs += 1 }
        asking.ask { runs += 1 }
        await settle(asking)
        XCTAssertEqual(runs, 1)
    }
}
