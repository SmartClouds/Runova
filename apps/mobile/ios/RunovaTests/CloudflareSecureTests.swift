import SwiftUI
import XCTest

@testable import Runova

/// The same fixtures and file names as `CloudflareSecureTest.kt`, for the comparison with Android.
@MainActor
final class CloudflareSecureTests: XCTestCase {
    private let on = CloudflareSecureAccessView(
        stage: .on, headline: "On: only your own name leads in", tone: .good,
        text: "If the name stops answering, the server opens SSH again by itself and closes it once the name is back.",
        domain: "runova-prod.example.com", works: true,
        doors: ["80", "443", "SSH"].map { CloudflareDoorView(label: "\($0) closed", open: false) },
        form: nil, risks: [], risksText: nil, accepted: false, steps: [], notes: [], problem: nil,
        primaryLabel: nil, canPrimary: false, canUndo: false, canCheck: true, canTurnOff: true, busy: false,
        proof: nil)

    private var form: CloudflareSecureAccessView {
        var form = on
        form.stage = .form
        form.headline = "Off: every address can try this server's ports"
        form.tone = .warning
        form.text =
            "No port closes until the computer has got in through the new name. If a step fails, the ports stay as they are."
        form.form = CloudflareSecureFormView(
            label: "runova-prod", zones: ["example.com", "example.org"], zone: "example.com",
            nameText: "runova-prod.example.com is free. Runova adds its DNS record for you.", nameBad: false,
            closeSsh: true, canCloseSsh: true,
            sshText:
                "Terminals and files in Runova keep working, through Cloudflare. Other SSH programs stop getting in.")
        form.primaryLabel = "Turn on secure access"
        form.canPrimary = true
        form.canCheck = false
        form.canTurnOff = false
        return form
    }

    private var failed: CloudflareSecureAccessView {
        var failed = on
        failed.stage = .failed
        failed.headline = "It stopped on the way"
        failed.tone = .bad
        failed.text = "Try again goes on from where it stopped. Undo takes back what was made."
        failed.doors = []
        failed.steps = [
            CloudflareStepView(label: "Check the server and the name", state: .done, detail: nil),
            CloudflareStepView(label: "Get the web server ready", state: .done, detail: nil),
            CloudflareStepView(
                label: "Connect the server to Cloudflare and add the DNS record", state: .done, detail: nil),
            CloudflareStepView(label: "Answer at runova-prod.example.com", state: .done, detail: nil),
            CloudflareStepView(
                label: "Get in through runova-prod.example.com from the computer", state: .failed, detail: nil),
            CloudflareStepView(label: "Close ports 80 and 443", state: .waiting, detail: nil),
            CloudflareStepView(label: "Move SSH behind Cloudflare", state: .waiting, detail: nil),
        ]
        failed.problem =
            "runova-prod.example.com did not answer in time. No port was closed, so you can still get in as before."
        failed.primaryLabel = "Try again"
        failed.canPrimary = true
        failed.canUndo = true
        failed.canCheck = false
        failed.canTurnOff = false
        return failed
    }

    private func view(_ secure: CloudflareSecureAccessView) -> AppView {
        fixtureView(
            connection: ConnectionView(
                systemId: 1, systemName: "Sam's desk", phase: .connected, safetyCode: nil, direct: true, error: nil),
            cloudflare: CloudflareScreen(
                loading: false, configured: true, problem: nil, accounts: [], zone: nil, tokenForm: nil,
                addDomain: nil, recordForm: nil, pointDomain: nil, ruleBuilder: nil, accessRuleForm: nil,
                emailGateForm: nil, ipLimitForm: nil, widgetForm: nil,
                servers: [CloudflareChoiceView(id: "srv-1", name: "prod")],
                origin: CloudflareOriginView(
                    serverId: "srv-1", serverName: "prod", loading: false, problem: nil, canAdmin: true, canOwn: true,
                    mode: .tunnel, modeLocked: false, modeNote: nil, lock: nil, lockProblem: nil, tunnel: nil,
                    tunnelProblem: nil, pending: nil, secure: secure),
                originDialog: nil, revealedSecret: nil, biometric: nil))
    }

    func testForm() throws {
        try renderSnapshot(view(form), "cloudflare-secure", tab: "cloudflare")
    }

    func testFailed() throws {
        try renderSnapshot(view(failed), "cloudflare-secure-failed", tab: "cloudflare")
    }

    func testOn() throws {
        try renderSnapshot(view(on), "cloudflare-secure-on", tab: "cloudflare")
    }
}
