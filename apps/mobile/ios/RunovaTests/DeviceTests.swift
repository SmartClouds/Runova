import SwiftUI
import XCTest

@testable import Runova

/// The same fixtures and file names as `DeviceTest.kt` and `GitTest.kt`, for the comparison with Android.
@MainActor
final class DeviceTests: XCTestCase {
    private let connected = ConnectionView(
        systemId: 1, systemName: "Sam's desk", phase: .connected, safetyCode: "483921", direct: true, error: nil)
    private let emptyGit = GitScreen(state: nil, loading: false, diff: nil, branches: [], stashes: [], tab: .changes)

    private func view(
        terminals: [TerminalItem] = [], terminal: TerminalView? = nil, processes: [TerminalProcessView] = [],
        git: GitScreen? = nil, gitMore: GitMoreScreen = GitMoreScreen(pr: nil, version: nil),
        selected: String? = "p1", confirm: ConfirmView? = nil
    ) -> AppView {
        fixtureView(
            connection: connected, selected: selected, terminals: terminals, terminal: terminal,
            processes: processes, git: git ?? emptyGit, confirm: confirm, gitMore: gitMore)
    }

    private func run(_ text: String, fg: UInt32? = nil, cursor: Bool = false) -> RunView {
        RunView(text: text, fg: fg, bg: nil, bold: false, italic: false, underline: false, inverse: false, cursor: cursor)
    }

    private var frame: FrameView {
        FrameView(
            cols: 40, rows: 4, cursor: CursorView(row: 2, col: 2),
            lines: [
                LineView(runs: [run("~/website")]),
                LineView(runs: [run("build ", fg: 0x7FD962), run("passed in 4s")]),
                LineView(runs: [run("$ "), run(" ", cursor: true)]),
                LineView(runs: []),
            ])
    }

    private func terminal(scrolled: Bool = false, ended: Bool = false, reason: String? = nil) -> TerminalView {
        TerminalView(
            sessionId: "t1", title: "Claude", detail: "Website \u{b7} Claude Code", frame: frame, scrolled: scrolled, ended: ended, endReason: reason)
    }

    private func file(
        _ path: String, _ group: GitGroup, _ letter: String, _ tone: GitTone, conflict: String? = nil,
        added: UInt32? = 3, removed: UInt32? = 1, selected: Bool = false
    ) -> GitFileView {
        let slash = path.lastIndex(of: "/")
        return GitFileView(
            path: path, origPath: nil, group: group, status: letter, conflict: conflict, additions: added,
            deletions: removed, binary: false, name: slash.map { String(path[path.index(after: $0)...]) } ?? path,
            folder: slash.map { String(path[..<$0]) }, letter: letter, statusLabel: letter, tone: tone,
            selected: selected)
    }

    private var files: [GitFileView] {
        [
            file("src/conflict.ts", .conflict, "!", .danger, conflict: "UU", added: nil, removed: nil),
            file("src/checkout/staged.ts", .staged, "M", .warning),
            file("src/changed.ts", .unstaged, "M", .warning, added: 24, removed: 7),
            file("old/legacy.ts", .unstaged, "D", .danger, added: 0, removed: 41),
            file("notes/new.md", .untracked, "U", .success, added: 12, removed: 0),
        ]
    }

    private let groups = [
        GitGroupView(group: .conflict, title: "Conflicts", count: 1, action: nil, actionLabel: nil, canDiscard: false),
        GitGroupView(
            group: .staged, title: "Staged", count: 1, action: .unstage, actionLabel: "Unstage all", canDiscard: false),
        GitGroupView(
            group: .unstaged, title: "Changes", count: 2, action: .stage, actionLabel: "Stage all", canDiscard: true),
        GitGroupView(
            group: .untracked, title: "Untracked", count: 1, action: .stage, actionLabel: "Stage all", canDiscard: true),
    ]

    private func state(
        _ list: [GitFileView]? = nil, operation: String? = nil, isRepo: Bool = true, upstream: String? = "origin/master"
    ) -> GitStateView {
        let shown = list ?? files
        return GitStateView(
            isRepo: isRepo, branch: "master", detached: false, upstream: upstream, ahead: 1, behind: 2,
            hasRemote: true, operation: operation, files: shown, truncated: false, hostName: "GitHub",
            changeLabel: "Pull request",
            groups: groups.filter { group in shown.contains { $0.group == group.group } },
            syncLabel: upstream == nil ? "Publish" : "Sync",
            syncDetail: upstream == nil ? "Not on the remote yet" : "1 to push, 2 to pull", canSync: true,
            stagedCount: UInt32(shown.filter { $0.group == .staged }.count), commitLabel: "Commit 1 file",
            operationLabel: operation.map { "A \($0) is in progress" })
    }

    private func screen(
        _ state: GitStateView?, diff: GitDiffView? = nil, tab: GitTab = .changes, branches: [GitBranchView] = [],
        stashes: [GitStashView] = [], selection: GitSelectionView? = nil, undo: GitUndoView? = nil
    ) -> GitScreen {
        GitScreen(
            state: state, loading: false, diff: diff, branches: branches, stashes: stashes, tab: tab,
            selection: selection, undo: undo,
            branchGroups: branches.isEmpty ? [] : [GitBranchGroupView(title: "Pinned", branches: branches)])
    }

    private let minute: Int64 = 60_000
    private let website = fixtureProject("p1", "Website", tags: ["web"], pinned: true)

    private func item(
        _ id: String, _ title: String, project: String?, cli: String?, _ status: AgentState?, minutesAgo: Int64
    ) -> TerminalItem {
        TerminalItem(
            sessionId: id, title: title, projectId: project, cliId: cli, status: status,
            createdAt: fixedNow - minutesAgo * minute)
    }

    private var busy: [TerminalItem] {
        [
            item("t1", "Claude", project: "p1", cli: "claude-code", .needsInput, minutesAgo: 5),
            item("t2", "Terminal", project: nil, cli: nil, nil, minutesAgo: 40),
            item("t3", "Codex", project: "p1", cli: "codex-cli", .working, minutesAgo: 12),
            item("t4", "Gemini", project: "p1", cli: "gemini-cli", .done, minutesAgo: 90),
            item("t5", "Review", project: nil, cli: "claude-code", .needsInput, minutesAgo: 2),
        ]
    }

    private func clis(_ list: CliListView? = nil, selected: String? = nil) -> AppView {
        fixtureView(
            connection: connected, projects: [website], selected: selected, terminals: busy,
            cliList: list ?? sampleClis(busy, projects: [website], selected: selected))
    }

    func testClis() throws {
        let items = Array(busy.prefix(2))
        try renderSnapshot(
            fixtureView(
                connection: connected, projects: [website], terminals: items,
                cliList: sampleClis(items, projects: [website])),
            "clis", tab: "clis")
    }

    func testClisGrouped() throws { try renderSnapshot(clis(), "clis-grouped", tab: "clis") }

    func testClisNeedsInput() throws {
        let list = sampleClis(busy, projects: [website], filter: .needsInput)
        XCTAssertEqual(list.countLabel, "2 of 5")
        XCTAssertEqual(list.groups.count, 1)
        XCTAssertNil(list.groups[0].title)
        try renderSnapshot(clis(list), "clis-needs-input", tab: "clis")
    }

    func testClisNoMatch() throws {
        let list = sampleClis(busy, projects: [website], query: "zzz")
        XCTAssertEqual(list.noMatch, "Nothing matches \u{201c}zzz\u{201d}.")
        try renderSnapshot(clis(list), "clis-no-match", tab: "clis")
    }

    func testClisByProject() throws {
        let list = sampleClis(busy, projects: [website], sort: .project)
        XCTAssertEqual(list.groups.map(\.title), ["Website", "No project"])
        try renderSnapshot(clis(list), "clis-by-project", tab: "clis")
    }

    func testTerminal() throws { try renderSnapshot(view(terminal: terminal()), "terminal", tab: "clis") }

    func testTerminalHistory() throws {
        try renderSnapshot(view(terminal: terminal(scrolled: true)), "terminal-history", tab: "clis")
    }

    private func attached(_ files: [MessageFileView], hold: String? = nil) -> TerminalView {
        TerminalView(
            sessionId: "t1", title: "Claude", detail: "Website \u{b7} Claude Code", frame: frame, scrolled: false,
            ended: false, endReason: nil, attachments: files, hold: hold)
    }

    private let sentPicture = MessageFileView(
        id: "1", name: "checkout.png", sizeLabel: "586 KB", handle: "h1", state: .ready)
    private let goingLog = MessageFileView(
        id: "2", name: "server.log", sizeLabel: "3 MB", handle: "h2", state: .sending(percent: 42))
    private let failedNotes = MessageFileView(
        id: "3", name: "notes.pdf", sizeLabel: "9 MB", handle: "h3",
        state: .failed(message: "This computer could not keep the file."))

    func testTerminalComposer() throws {
        try renderSnapshot(
            view(terminal: attached([sentPicture, goingLog], hold: "Sending server.log\u{2026}")), "terminal-composer",
            tab: "clis")
    }

    func testTerminalEditor() throws {
        let editor = TerminalEditor(
            terminal: attached([sentPicture, failedNotes], hold: "notes.pdf was not sent. Try again or remove it."),
            text: .constant("The total on the checkout page is wrong when a discount code is used."),
            wide: .constant(true), error: nil, intents: ComposerIntents(), dismissError: {})
        try renderSnapshot(RunovaTheme(dark: true) { editor }, "terminal-editor")
    }

    private func said(_ key: String, _ text: String, starts: Bool = false, ends: Bool = false) -> ChatEntryView {
        let words = TextSpan(text: text, bold: false, italic: false, code: false, strike: false, link: nil)
        let block = TextBlock(kind: .paragraph, depth: 0, marker: nil, spans: [words])
        return ChatEntryView(
            key: key, body: .reply(blocks: [block]), startsReply: starts, copy: text, endsReply: ends)
    }

    private func chat(
        _ entries: [ChatEntryView], status: AgentState = .idle, phase: ChatPhase = .ready,
        sent: [ChatWaitingView] = []
    ) -> TerminalView {
        TerminalView(
            sessionId: "t1", title: "Claude", detail: "Website \u{b7} Claude Code", frame: frame, scrolled: false,
            ended: false, endReason: nil, canChat: true,
            chat: ChatView(
                phase: phase, cliName: "Claude Code", status: status, earlier: false, entries: entries, sent: sent,
                problem: nil))
    }

    private var conversation: [ChatEntryView] {
        let code = "return sum * (1 - discount);"
        let tests = ChatToolView(
            kind: .shell, verb: "Ran", title: "pnpm test", detail: nil, state: .done, output: "Tests  35 passed (35)",
            diff: [])
        let edit = ChatToolView(
            kind: .edit, verb: "Edited", title: "total.ts", detail: nil, state: .done, output: nil,
            diff: [ChatDiffLine(added: true, text: code)])
        return [
            ChatEntryView(
                key: "1", body: .you(text: "The total is wrong when a discount code is used.", images: 1),
                startsReply: false, copy: "The total is wrong when a discount code is used."),
            said("2", "I'll look at how it is worked out.", starts: true),
            ChatEntryView(key: "3", body: .tool(tool: edit), startsReply: false, copy: code),
            ChatEntryView(key: "4", body: .tool(tool: tests), startsReply: false, copy: "pnpm test"),
            said("5", "Fixed, and all 35 tests pass.", ends: true),
        ]
    }

    func testChat() throws { try renderSnapshot(view(terminal: chat(conversation)), "ios-chat", tab: "clis") }

    func testChatWorking() throws {
        let sent = [ChatWaitingView(key: "s1", text: "then commit", files: 1)]
        try renderSnapshot(
            view(terminal: chat(conversation, status: .working, sent: sent)), "ios-chat-working", tab: "clis")
    }

    func testChatQuestion() throws {
        try renderSnapshot(
            view(terminal: chat(conversation, status: .needsInput)), "ios-chat-question", tab: "clis")
    }

    func testChatEmpty() throws {
        try renderSnapshot(view(terminal: chat([], phase: .waiting)), "ios-chat-empty", tab: "clis")
    }

    func testTerminalCopy() throws {
        var copying = terminal()
        copying.copying = TerminalCopyView(text: "~/website\nbuild passed in 4s\n$", shownFrom: 0)
        try renderSnapshot(view(terminal: copying), "ios-terminal-copy", tab: "clis")
    }

    func testTheCopyPageOpensWhereTheTerminalWas() throws {
        let lines = (1...200).map { "line \($0)" }
        let text = lines.joined(separator: "\n")
        let view = OpeningTextView(frame: CGRect(x: 0, y: 0, width: 300, height: 400))
        view.isEditable = false
        view.font = .monospacedSystemFont(ofSize: 12, weight: .regular)
        view.text = text
        view.opensAt = (text as NSString).range(of: "line 150").location
        view.layoutIfNeeded()

        XCTAssertGreaterThan(view.contentOffset.y, 1000)
        XCTAssertNil(view.opensAt)
        XCTAssertTrue(view.isSelectable)
    }

    func testTerminalEnded() throws {
        try renderSnapshot(
            view(terminal: terminal(ended: true, reason: "That terminal has closed.")), "terminal-ended", tab: "clis")
    }

    func testGit() throws {
        try renderSnapshot(view(git: screen(state())), "git", tab: "git")
    }

    func testGitClean() throws {
        try renderSnapshot(view(git: screen(state([]))), "git-clean", tab: "git")
    }

    func testGitSelection() throws {
        let list = files.map { each -> GitFileView in
            var copy = each
            copy.selected = each.group == .unstaged
            return copy
        }
        let selection = GitSelectionView(
            group: .unstaged, paths: ["src/changed.ts", "old/legacy.ts"], count: 2, label: "2 files selected",
            actions: [.stage, .discard])
        try renderSnapshot(view(git: screen(state(list), selection: selection)), "git-selection", tab: "git")
    }

    func testGitCommit() throws {
        let shown = view(git: screen(state()))
        // A sheet opens from its button, so the test starts the section with it open and filled in.
        let root = RunovaTheme(dark: true) {
            AppRoot(view: shown, tab: .constant("git"), intents: AppIntents())
        }
        .environment(\.gitSheetPreset, GitSheetPreset(sheet: .commit, message: "Fix the total"))
        try renderSnapshot(root, "git-commit")
    }

    func testGitUndo() throws {
        let undo = GitUndoView(label: "Discarded changes in 2 files.", token: "t")
        try renderSnapshot(view(git: screen(state(), undo: undo)), "git-undo", tab: "git")
    }

    private func reviewLine(
        _ kind: DiffLineKind, _ text: String, _ old: UInt32? = nil, _ new: UInt32? = nil, hunk: UInt32? = 0,
        picked: Bool = false
    ) -> DiffLineView {
        DiffLineView(kind: kind, text: text, oldLine: old, newLine: new, hunk: hunk, selected: picked)
    }

    private func twoHunks(picked: Set<Int> = []) -> [DiffLineView] {
        [
            reviewLine(.hunk, "@@ -10,3 +12,4 @@ export function cartTotal(cart: Cart): Money {"),
            reviewLine(.context, "  const subtotal = sumLines(cart.lines);", 10, 12),
            reviewLine(.removed, "  return subtotal - discount;", 11, nil, picked: picked.contains(2)),
            reviewLine(.added, "  const before = subtotal - discount;", nil, 13, picked: picked.contains(3)),
            reviewLine(.added, "  return Math.max(before - giftCards, 0);", nil, 14, picked: picked.contains(4)),
            reviewLine(.context, "}", 12, 15),
            reviewLine(.hunk, "@@ -40 +43,0 @@", hunk: 1),
            reviewLine(.removed, "export const legacy = true;", 40, nil, hunk: 1),
        ]
    }

    private let reviewHunks = [
        DiffHunkView(
            index: 0, line: 0, title: "Lines 12 to 15", context: "export function cartTotal(cart: Cart): Money {",
            additions: 2, deletions: 1, selected: false),
        DiffHunkView(index: 1, line: 6, title: "Old line 40", context: nil, additions: 0, deletions: 1, selected: false),
    ]

    private func review(
        group: GitGroup = .unstaged, lines: [DiffLineView]? = nil, hunks: [DiffHunkView]? = nil,
        actions: [GitFileAction] = [.stage, .discard], canPick: Bool = true, picked: String? = nil,
        image: GitImageDiffView? = nil, note: String? = nil, path: String = "src/cart/total.ts"
    ) -> GitDiffView {
        let shown = lines ?? twoHunks()
        let parts = path.split(separator: "/")
        return GitDiffView(
            path: path, group: group, loading: false, binary: false, tooLarge: false, lines: shown,
            name: String(parts.last ?? ""), folder: parts.count > 1 ? parts.dropLast().joined(separator: "/") : nil,
            origPath: nil, additions: UInt32(shown.filter { $0.kind == .added }.count),
            deletions: UInt32(shown.filter { $0.kind == .removed }.count), hunks: hunks ?? reviewHunks,
            actions: actions, canPick: canPick, selectionLabel: picked, hideWhitespace: false, wrap: false,
            position: "2 of 3", hasPrevious: true, hasNext: true, image: image, note: note, originalId: nil,
            modifiedId: nil)
    }

    func testGitDiff() throws {
        try renderSnapshot(view(git: screen(state(), diff: review())), "git-diff", tab: "git")
    }

    func testGitDiffPicked() throws {
        let diff = review(lines: twoHunks(picked: [2, 3]), picked: "2 lines picked")
        try renderSnapshot(view(git: screen(state(), diff: diff)), "git-diff-picked", tab: "git")
    }

    func testGitDiffConflict() throws {
        let lines = [
            reviewLine(.context, "export const rate = {", nil, 1, hunk: nil),
            reviewLine(.marker, "<<<<<<< HEAD", nil, 2, hunk: nil),
            reviewLine(.context, "  vat: 0.21,", nil, 3, hunk: nil),
            reviewLine(.marker, "=======", nil, 4, hunk: nil),
            reviewLine(.context, "  vat: 0.2,", nil, 5, hunk: nil),
            reviewLine(.marker, ">>>>>>> feature/rates", nil, 6, hunk: nil),
            reviewLine(.context, "};", nil, 7, hunk: nil),
        ]
        let diff = review(
            group: .conflict, lines: lines, hunks: [], actions: [], canPick: false, note: "1 conflict in this file",
            path: "src/rates.ts")
        try renderSnapshot(view(git: screen(state(), diff: diff)), "git-diff-conflict", tab: "git")
    }

    func testGitDiffImage() throws {
        func png(_ color: UIColor) -> Data {
            UIGraphicsImageRenderer(size: CGSize(width: 48, height: 32)).pngData { context in
                color.setFill()
                context.fill(CGRect(x: 0, y: 0, width: 48, height: 32))
            }
        }
        let image = GitImageDiffView(
            before: GitImageSideView(bytes: png(UIColor(red: 0.06, green: 0.73, blue: 0.51, alpha: 1)), label: "3 KB"),
            after: GitImageSideView(bytes: png(UIColor(red: 0.96, green: 0.62, blue: 0.04, alpha: 1)), label: "4 KB"),
            tooLarge: false)
        let diff = review(lines: [], hunks: [], canPick: false, image: image, path: "public/gift-card.png")
        try renderSnapshot(view(git: screen(state(), diff: diff)), "git-diff-image", tab: "git")
    }

    private let historyHash = "7d2e4f1a9b3c5d6e7f8091a2b3c4d5e6f7081920"

    private func historyRow(
        _ hash: String, _ subject: String, _ author: String, _ when: String, tags: [String] = [], merge: Bool = false
    ) -> GitCommitRowView {
        GitCommitRowView(
            hash: hash, shortHash: String(hash.prefix(7)), subject: subject, author: author, when: when, tags: tags,
            merge: merge)
    }

    private func sampleHistory() -> GitHistoryView {
        let levels = Data((0..<84).map { day -> UInt8 in
            if day > 70 { return [0, 2, 3, 1, 4, 2, 0][day % 7] }
            if day % 5 == 0 { return 1 }
            return day % 11 == 0 ? 2 : 0
        })
        return GitHistoryView(
            branch: "master", current: true, loading: false, loadingMore: false,
            commits: [
                historyRow(historyHash, "Count gift cards in the cart total", "Sam Doe", "3h ago"),
                historyRow(
                    "4a8b1c2d3e4f5061728394a5b6c7d8e9f0a1b2c3", "Merge branch 'fix/rounding' into master", "Ana Ruiz",
                    "19h ago", merge: true),
                historyRow("9e1f2a3b4c5d6e7f8091a2b3c4d5e6f708192a3b", "Round totals to whole cents", "Ana Ruiz", "21h ago"),
                historyRow(
                    "2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e", "Show the gift card balance on checkout", "Sam Doe",
                    "2d ago", tags: ["v2.3.0"]),
            ],
            more: true, activity: GitActivityView(levels: levels, label: "41 commits in the last 12 weeks"),
            problem: nil)
    }

    private func sampleCommit(stash: String? = nil) -> GitCommitView {
        func file(_ path: String, _ status: String, _ added: UInt32, _ removed: UInt32, from: String? = nil, binary: Bool = false)
            -> GitCommitFileView
        {
            let parts = path.split(separator: "/")
            return GitCommitFileView(
                path: path, name: String(parts.last ?? ""),
                folder: parts.count > 1 ? parts.dropLast().joined(separator: "/") : nil, origPath: from,
                status: status, additions: added, deletions: removed, binary: binary)
        }
        return GitCommitView(
            hash: historyHash,
            title: stash == nil ? "Commit 7d2e4f1" : "On master: half done balance tooltip", shortHash: "7d2e4f1",
            subject: "Count gift cards in the cart total",
            body: "A gift card now comes off the total before tax, the way the shop's terms say it should.\n\nCloses #212.",
            author: "Sam Doe", email: "sam@example.com", when: "3h ago", date: "20 Dec 2026 at 09:41",
            parents: ["1f3c9a7"], tags: ["v2.4.0"],
            files: [
                file("src/cart/total.ts", "M", 4, 1),
                file("src/cart/total.test.ts", "M", 18, 0),
                file("src/cart/cards.ts", "R", 0, 0, from: "src/cart/giftCards.ts"),
                file("public/gift-card.png", "A", 0, 0, binary: true),
            ],
            additions: 22, deletions: 1, filesLabel: "4 files changed", truncated: false, loading: false, stash: stash)
    }

    private func historyScreen(tab: GitTab, commit: GitCommitView? = nil) -> GitScreen {
        GitScreen(
            state: state(), loading: false, diff: nil, branches: [], stashes: [], tab: tab, selection: nil, undo: nil,
            working: nil, history: sampleHistory(), commit: commit)
    }

    func testGitHistory() throws {
        try renderSnapshot(view(git: historyScreen(tab: .history)), "git-history", tab: "git")
    }

    func testGitCommitDetail() throws {
        try renderSnapshot(
            view(git: historyScreen(tab: .history, commit: sampleCommit())), "git-commit-detail", tab: "git")
    }

    func testGitStash() throws {
        try renderSnapshot(
            view(git: historyScreen(tab: .branches, commit: sampleCommit(stash: "stash@{0}"))), "git-stash", tab: "git")
    }

    private func branch(
        _ name: String, _ detail: String, current: Bool = false, local: Bool = true, remote: Bool = true,
        isDefault: Bool = false, worktree: String? = nil
    ) -> GitBranchView {
        GitBranchView(
            name: name, current: current, local: local, remote: remote, isDefault: isDefault, upstream: nil,
            ahead: 0, behind: 0, gone: false, worktree: worktree, detail: detail)
    }

    private func branchesScreen(sheet: GitSheet? = nil) -> GitScreen {
        let cart = branch("feat/cart", "origin/feat/cart · 2 to push", current: true)
        let main = branch("main", "origin/main · 3 to pull", isDefault: true)
        let groups = [
            GitBranchGroupView(title: "Pinned", branches: [cart, main]),
            GitBranchGroupView(
                title: "On this computer",
                branches: [
                    branch("feat/search", "origin/feat/search · Up to date"),
                    branch("fix/old", "origin/fix/old was deleted", remote: false),
                    branch(
                        "fix/tax", "Open in shop-fix-tax · Only on this computer", remote: false,
                        worktree: "shop-fix-tax"),
                ]),
            GitBranchGroupView(title: "Only on the remote", branches: [branch("release", "Only on the remote", local: false)]),
        ]
        let worktrees = [
            GitWorktreeView(
                id: "w1", folder: "shop-fix-tax", title: "fix/tax", branch: "fix/tax", base: "main", missing: false,
                locked: false, detail: "2 changes · 3 ahead of main · 1 behind", canMerge: true),
            GitWorktreeView(
                id: "w2", folder: "shop-spike", title: "spike", branch: "spike", base: "main", missing: true,
                locked: false, detail: "Its folder is gone", canMerge: false),
        ]
        return GitScreen(
            state: state(), loading: false, diff: nil, branches: groups.flatMap { $0.branches }, stashes: [],
            tab: .branches, selection: nil, undo: nil, branchGroups: groups, worktrees: worktrees)
    }

    func testGitBranchGroups() throws {
        try renderSnapshot(view(git: branchesScreen()), "git-branches-groups", tab: "git")
    }

    func testGitBranchSheet() throws {
        let root = RunovaTheme(dark: true) {
            AppRoot(view: self.view(git: self.branchesScreen()), tab: .constant("git"), intents: AppIntents())
        }
        .environment(\.gitSheetPreset, GitSheetPreset(sheet: .branch("feat/search")))
        try renderSnapshot(root, "git-branch-sheet")
    }

    func testGitNewBranch() throws {
        let root = RunovaTheme(dark: true) {
            AppRoot(view: self.view(git: self.branchesScreen()), tab: .constant("git"), intents: AppIntents())
        }
        .environment(\.gitSheetPreset, GitSheetPreset(sheet: .newBranch))
        try renderSnapshot(root, "git-new-branch")
    }

    private func prPage(merged: GitPrMergeResultView? = nil) -> GitPrView {
        let info = GitPrInfoView(
            number: 214, numberLabel: "#214", title: "Pay with gift cards at checkout", url: "https://x/214",
            stateLabel: "Open", reviewLabel: "Review needed", meta: "+412 -38", unresolvedLabel: "1 open review thread",
            checksFailed: true, head: "feat/gift-cards", base: "main",
            checks: [
                GitPrCheckView(name: "e2e (chromium)", state: .failed, url: "https://ci/88"),
                GitPrCheckView(name: "lint", state: .running, url: nil),
                GitPrCheckView(name: "build", state: .passed, url: "https://ci/87"),
            ],
            checksLabel: "1 failed · 1 running · 1 passed",
            openThreads: [
                GitPrThreadView(
                    id: "t1", place: "src/checkout/giftCard.ts · line 42", resolved: false, outdated: false,
                    comments: [
                        GitPrCommentView(author: "priya", body: "Should a card with no balance left still show up here?", ago: "3h ago"),
                        GitPrCommentView(author: "sam", body: "Good catch, I'll hide empty ones.", ago: "2h ago"),
                    ]),
            ],
            resolvedThreads: [
                GitPrThreadView(
                    id: "t2", place: "README.md", resolved: true, outdated: false,
                    comments: [GitPrCommentView(author: "lee", body: "Mention the new env var.", ago: "1d ago")]),
            ],
            threadsLabel: "1 open · 1 resolved",
            warnings: ["1 check failed.", "It needs an approving review."],
            methods: [
                GitPrMethodView(key: "squash", label: "Squash and merge", detail: "All commits become one commit on main"),
                GitPrMethodView(key: "rebase", label: "Rebase and merge", detail: "Commits are replayed onto main one by one"),
            ],
            isOpen: true, canMerge: true)
        return GitPrView(
            loading: false, title: "Pull request", openLabel: "Open on GitHub", createLabel: "Open pull request",
            finishLabel: "Finish on GitHub", branchLabel: "feat/gift-cards", base: "main", aheadLabel: "0 commits to send",
            dirty: false, canCreate: false, note: nil, pr: info, suggesting: false, suggestion: nil, reviewing: false,
            review: nil, reviewNote: nil, fallbackUrl: nil, error: nil, mergeResult: merged)
    }

    func testGitPrReview() throws {
        let more = GitMoreScreen(pr: prPage(), version: nil)
        try renderSnapshot(view(git: screen(state(), tab: .pullRequest), gitMore: more), "git-pr-checks", tab: "git")
    }

    func testGitPrMerged() throws {
        let result = GitPrMergeResultView(
            title: "Merged, but the cleanup stopped", merged: true, ok: false,
            steps: [
                GitPrStepView(label: "Merge on GitHub", ok: true, message: "Merged #214."),
                GitPrStepView(label: "Switch to main", ok: true, message: "Switched to main."),
                GitPrStepView(label: "Delete feat/gift-cards", ok: false, message: "feat/gift-cards has commits nowhere else."),
            ],
            canRetryCleanup: true)
        let more = GitMoreScreen(pr: prPage(merged: result), version: nil)
        try renderSnapshot(view(git: screen(state(), tab: .pullRequest), gitMore: more), "git-pr-merged", tab: "git")
    }

    func testGitBranches() throws {
        let git = screen(
            state(), tab: .branches,
            branches: [
                GitBranchView(name: "master", current: true, local: true),
                GitBranchView(name: "dev", current: false, local: true),
            ],
            stashes: [GitStashView(reference: "stash@{0}", message: "WIP on master")])
        try renderSnapshot(view(git: git), "git-branches", tab: "git")
    }

    func testStatus() throws {
        let system = SystemStatsView(
            cpuPercent: 12.5, cpuLabel: "12.5%", cpuDetail: "Ryzen 9, 16 cores", memPercent: 50,
            memLabel: "8 GB of 16 GB", netDownLabel: "1.5 MB/s", netUpLabel: "2 KB/s")
        let window = LimitWindowView(
            label: "5 hours", percent: 25, percentLabel: "25%", resetsLabel: "Resets in 3h 12m")
        let status = StatusScreen(
            system: system, loading: false,
            limits: [
                LimitChipView(
                    providerId: "claude-code", name: "Claude", plan: "Max", state: .ok, windows: [window], problem: nil)
            ],
            providers: [], detail: nil,
            computer: [
                ComputerItemView(id: "agents", title: "Agents", value: "2 working", detail: nil, attention: false)
            ])
        try renderSnapshot(fixtureView(connection: connected, status: status), "status", tab: "status")
    }

    private var vaultEntry: VaultEntryView {
        VaultEntryView(
            id: "e1", title: "GitHub", subtitle: "sam", favorite: true, editable: true,
            secrets: [
                VaultSecretField(key: "password", label: "Password", custom: false),
                VaultSecretField(key: "f1", label: "PIN", custom: true),
            ])
    }

    private func vaultScreen(_ state: VaultLockState, open: String? = nil) -> VaultScreen {
        VaultScreen(
            state: state, loading: false, onShow: true, inBackground: false, unlockError: nil,
            entries: state == .unlocked ? [vaultEntry] : [], openEntry: open, biometric: nil, revealed: nil)
    }

    func testVaultLocked() throws {
        try renderSnapshot(
            fixtureView(connection: connected, vault: vaultScreen(.locked)), "vault-locked", tab: "vault")
    }

    func testVault() throws {
        try renderSnapshot(fixtureView(connection: connected, vault: vaultScreen(.unlocked)), "vault", tab: "vault")
    }

    func testVaultEntry() throws {
        try renderSnapshot(
            fixtureView(connection: connected, vault: vaultScreen(.unlocked, open: "e1")), "vault-entry", tab: "vault")
    }

    func testDeviceMenu() throws {
        let shell = RunovaTheme(dark: true) {
            DeviceShell(
                view: fixtureView(connection: self.connected), connection: self.connected, tab: .constant("vault"),
                intents: AppIntents(), showsMenu: true)
        }
        try renderSnapshot(shell, "device-menu")
    }

    func testPipelinesIsInTheBar() throws {
        try renderSnapshot(fixtureView(connection: connected), "pipelines-tab", tab: "pipelines")
    }

    func testDeploy() throws {
        let deploy = DeployScreen(
            servers: [
                DeployServerView(
                    id: "srv1", name: "Prod", host: "10.0.0.1", stateLabel: "Online", online: true, problem: nil),
                DeployServerView(
                    id: "srv2", name: "Lab", host: "10.0.0.2", stateLabel: "Needs sign-in", online: false, problem: nil),
            ], loading: false, server: nil, logs: nil, traffic: nil)
        try renderSnapshot(fixtureView(connection: connected, deploy: deploy), "deploy", tab: "deploy")
    }

    private func monitor(
        id: String, name: String, source: MonitorSource, state: MonitorState, label: String, detail: String?,
        checks: [MonitorCheckView]
    ) -> MonitorView {
        MonitorView(
            id: id, name: name, source: source, state: state, stateLabel: label, detail: detail,
            latencyLabel: source == .local ? "42 ms" : nil, uptimeLabel: source == .local ? "99.5%" : "90.0%",
            paused: false, canCheck: source == .local, canPause: true, samples: [],
            address: source == .local ? "api.example.com/health" : "shop.example.com/health",
            place: source == .local ? "web-1" : "Northwind, Production", version: source == .local ? "1.4.2" : nil,
            intervalLabel: "1m", checkedLabel: "Checked 1m ago",
            nextLabel: source == .local ? "Next check in 1m" : "From Frankfurt", checks: checks,
            checksLabel: "Last \(checks.count) checks", servicesLabel: "3 services, 1 failing")
    }

    private var monitors: (MonitorView, MonitorView) {
        let up = MonitorCheckView(state: .up, latencyMs: 40)
        let api = monitor(
            id: "h1", name: "API", source: .local, state: .up, label: "Up", detail: "All good",
            checks: Array(repeating: up, count: 24) + [MonitorCheckView(state: .degraded, latencyMs: 900), up])
        let shop = monitor(
            id: "m1", name: "Shop", source: .cloud, state: .down, label: "Down", detail: "Timed out",
            checks: [up, MonitorCheckView(state: .down, latencyMs: nil)])
        return (api, shop)
    }

    private func monitoringScreen(detail: MonitorDetailView? = nil) -> MonitoringScreen {
        let (api, shop) = monitors
        return MonitoringScreen(
            local: [api], cloud: [shop], loading: false, localNote: nil, open: detail?.monitor.id,
            summary: MonitorSummaryView(
                headline: "1 monitor down", uptimeLabel: "94.8%", caption: "Uptime, last 24 hours, 2 of 2 watched",
                up: 1, degraded: 0, down: 1, paused: 0),
            filter: .all,
            groups: [
                MonitorGroupView(title: "On this computer", note: nil, monitors: [api]),
                MonitorGroupView(title: "Runova Cloud", note: nil, monitors: [shop]),
            ],
            emptyNote: nil, detail: detail)
    }

    func testMonitoring() throws {
        try renderSnapshot(
            fixtureView(connection: connected, monitoring: monitoringScreen()), "monitoring", tab: "monitoring")
    }

    func testMonitorDetail() throws {
        let (api, _) = monitors
        let fact = { (label: String, value: String) in MonitorFactView(label: label, value: value) }
        // On their own with a type, since Swift gives up on them inside the big value below.
        let points: [Double?] = (0..<24).map { (hour: Int) -> Double? in
            if hour == 6 { return nil }
            return 40 + Double(hour % 7) * 5
        }
        let peaks: [Double?] = (0..<24).map { (hour: Int) -> Double? in
            if hour == 6 { return nil }
            return 90 + Double(hour % 4) * 40
        }
        let detail = MonitorDetailView(
            monitor: api,
            stats: [
                fact("Response time", "42 ms"), fact("Uptime, 24 h", "99.5%"), fact("Average", "78 ms"),
                fact("Slowest", "900 ms"),
            ],
            chart: MonitorChartView(
                points: points, peaks: peaks,
                max: 500, yLabels: ["500 ms", "250 ms", "0"], lineLabel: "Median", peakLabel: "Slowest 5%",
                startLabel: "24h ago", endLabel: "Now"),
            services: [
                MonitorServiceView(
                    name: "postgres:connection", state: .up, stateLabel: "Passing", reading: "12 ms", message: nil),
                MonitorServiceView(
                    name: "redis", state: .down, stateLabel: "Failing", reading: nil, message: "Connection refused"),
            ],
            servicesNote: nil,
            incidents: [
                MonitorIncidentView(
                    title: "Redis was down", state: .down, whenLabel: "1h ago", lastedLabel: "Lasted 10m", open: false)
            ],
            facts: [fact("Address", "https://api.example.com/health"), fact("HTTP status", "200")],
            confirmingNote: nil, loading: false)
        try renderSnapshot(
            fixtureView(connection: connected, monitoring: monitoringScreen(detail: detail)), "monitor-detail",
            tab: "monitoring")
    }

    private var errorIssue: ErrorIssueView {
        ErrorIssueView(
            connectionId: "c1", id: "42", shortId: "WEB-3F", title: "TypeError: boom", culprit: "checkout/index",
            level: .error, levelLabel: "Error", status: .unresolved, statusLabel: "Unresolved", newLabel: "New",
            detailLabel: "Website, 2h ago, 12 events, 1 user", activityLabel: "12 events, 1 user, 2h ago")
    }

    func testErrors() throws {
        let errors = ErrorsScreen(
            open: true, loading: false, issues: [errorIssue], note: nil, problems: [], cutNote: nil, detail: nil)
        try renderSnapshot(fixtureView(connection: connected, errors: errors), "errors", tab: "monitoring")
    }

    func testErrorDetail() throws {
        let detail = ErrorDetailView(
            connectionId: "c1", issueId: "42", loading: false, issue: errorIssue,
            metaLabel: "production, release 1.4.2", message: nil,
            exceptions: [
                ErrorExceptionView(title: "TypeError: boom", unhandled: true, frames: ["app.ts:7 in run", "lib.ts"])
            ],
            request: "POST https://x.test/pay", tags: ["browser: Chrome"], canResolve: true, canReopen: false,
            writeNote: nil)
        let errors = ErrorsScreen(
            open: true, loading: false, issues: [errorIssue], note: nil, problems: [], cutNote: nil, detail: detail)
        try renderSnapshot(fixtureView(connection: connected, errors: errors), "error-detail", tab: "monitoring")
    }

    func testPipelines() throws {
        let run = PipelineRunView(
            id: 100, title: "Fix it", branch: "master", number: 12, state: .running, stateLabel: "Running",
            canCancel: true)
        let status = PipelinesStatusView(
            problem: nil, workflows: [WorkflowView(id: 7, name: "CI", canDispatch: true, run: run, inputs: [])],
            hostName: "GitHub", dispatchLabel: "Run workflow", emptyTitle: "No workflows",
            emptyBody: "This repository has no GitHub Actions workflows.")
        let pipelines = PipelinesScreen(
            status: status, loading: false, run: nil, log: nil, dispatchForm: nil, overview: nil,
            overviewLoading: false, showAll: false)
        try renderSnapshot(
            fixtureView(connection: connected, selected: "p1", pipelines: pipelines), "pipelines", tab: "pipelines")
    }

    func testPipelinesOverview() throws {
        let overview = PipelinesOverviewView(
            problem: nil,
            projects: [
                PipelineProjectView(
                    projectId: "p2", name: "API", ci: ProjectCiView(state: .failed, label: "Failed"),
                    summary: "3 workflows · 1 failed · 1 running",
                    latest: OverviewRunView(
                        workflowName: "CI", title: "Ship it", detail: "#41 on main", state: .running,
                        stateLabel: "Running")),
                PipelineProjectView(projectId: "p3", name: "Docs", ci: nil, summary: "No runs yet", latest: nil),
            ])
        let pipelines = PipelinesScreen(
            status: nil, loading: false, run: nil, log: nil, dispatchForm: nil, overview: overview,
            overviewLoading: false, showAll: false)
        try renderSnapshot(
            fixtureView(connection: connected, pipelines: pipelines), "pipelines-overview", tab: "pipelines")
    }

    func testProjectBadges() throws {
        let project = fixtureProject(
            "p1", "Website", tags: ["web"], pinned: true, ci: ProjectCiView(state: .failed, label: "Failed"))
        try renderSnapshot(fixtureView(connection: connected, projects: [project]), "projects-badges", tab: "projects")
    }

    func testAccount() throws {
        let account = AccountScreen(
            profile: ProfileView(name: "Sam", email: "sam@example.com", twoFactor: true), loading: false,
            sessions: [
                SessionView(id: 4, title: "Pixel", detail: "Runova app, android", current: true),
                SessionView(id: 9, title: "Sam's desk", detail: "Runova desktop app, windows", current: false),
            ],
            activity: [ActivityView(id: 1, action: "signed in", detail: "Pixel")],
            teams: [TeamView(id: 3, name: "Acme", role: "Owner", roleKey: "owner", memberCount: 2)],
            invitations: [MyInvitationView(id: 7, team: "Beta", role: "Member", invitedBy: "Lee")],
            team: nil, stepUp: nil)
        try renderSnapshot(fixtureView(account: account), "account", tab: "account")
    }

    func testInbox() throws {
        let screen = NotificationsScreen(
            items: [
                NotificationItemView(
                    id: 1, title: "Deploy failed on prod", body: "", category: "deploys", destination: .inbox,
                    read: false, itemId: nil, whenLabel: "1h ago")
            ],
            unread: 1, loading: false, preferences: [], settingsOpen: false, banner: nil)
        try renderSnapshot(fixtureView(notifications: screen), "inbox", tab: "inbox")
    }

    func testConfirm() throws {
        let question = ConfirmView(
            title: "Discard these changes?", detail: "a.ts goes back.", action: "Discard", danger: true)
        try renderSnapshot(view(confirm: question), "confirm", tab: "git")
    }
}

/// The dashboard before anything has come (E179).
let emptyDashboard = DashboardScreen(
    loading: false, outdated: nil, hero: nil, gauges: [], cores: [], trends: [], network: nil, tokens: nil, disks: [],
    agents: nil, limits: [])

/// One place to build what the core publishes, so a new screen changes only this function.
func fixtureView(
    auth: AuthState = .signedIn, systems: [SystemView] = [], connection: ConnectionView? = nil,
    projects: [ProjectView] = [], archivedProjects: [ProjectView] = [], projectList: ProjectListView? = nil,
    selected: String? = nil, terminals: [TerminalItem] = [], cliList: CliListView? = nil,
    terminal: TerminalView? = nil, processes: [TerminalProcessView] = [],
    git: GitScreen = GitScreen(state: nil, loading: false, diff: nil, branches: [], stashes: [], tab: .changes),
    status: StatusScreen = StatusScreen(system: nil, loading: false, limits: [], providers: [], detail: nil, computer: []),
    dashboard: DashboardScreen = emptyDashboard,
    vault: VaultScreen = VaultScreen(
        state: .unknown, loading: false, onShow: false, inBackground: false, unlockError: nil, entries: [], openEntry: nil, biometric: nil,
        revealed: nil),
    deploy: DeployScreen = DeployScreen(servers: [], loading: false, server: nil, logs: nil, traffic: nil),
    cloudflare: CloudflareScreen = CloudflareScreen(
        loading: false, configured: false, problem: nil, accounts: [], zone: nil, tokenForm: nil, addDomain: nil,
        recordForm: nil, pointDomain: nil, ruleBuilder: nil, accessRuleForm: nil, emailGateForm: nil,
        ipLimitForm: nil, widgetForm: nil, servers: [], origin: nil, originDialog: nil,
                revealedSecret: nil, biometric: nil),
    monitoring: MonitoringScreen = MonitoringScreen(
        local: [], cloud: [], loading: false, localNote: nil, open: nil,
        summary: MonitorSummaryView(
            headline: "No monitors yet", uptimeLabel: nil, caption: "Uptime, last 24 hours", up: 0, degraded: 0,
            down: 0, paused: 0),
        filter: .all, groups: [], emptyNote: nil, detail: nil),
    errors: ErrorsScreen = ErrorsScreen(
        open: false, loading: false, issues: [], note: nil, problems: [], cutNote: nil, detail: nil),
    pipelines: PipelinesScreen = PipelinesScreen(
        status: nil, loading: false, run: nil, log: nil, dispatchForm: nil, overview: nil, overviewLoading: false,
        showAll: false),
    account: AccountScreen = AccountScreen(
        profile: nil, loading: false, sessions: [], activity: [], teams: [], invitations: [], team: nil, stepUp: nil),
    notifications: NotificationsScreen = NotificationsScreen(
        items: [], unread: 0, loading: false, preferences: [], settingsOpen: false, banner: nil),
    remote: RemoteView? = nil,
    notice: String? = nil, confirm: ConfirmView? = nil, error: String? = nil,
    showIntro: Bool = false, appVersion: String = "1.0.0",
    studio: StudioScreen = StudioScreen(loading: false, note: nil, videos: [], composer: nil, video: nil),
    gitTools: GitToolsScreen = GitToolsScreen(tags: nil, ai: nil, resolving: nil),
    autoFix: [AutoFixSessionView] = [],
    prompts: PromptsScreen = PromptsScreen(
        options: nil, generating: false, result: nil, error: nil, templates: [], history: [], scheduled: []),
    studioTools: StudioToolsScreen = StudioToolsScreen(voice: nil, narration: nil, timeline: nil, download: nil),
    gitMore: GitMoreScreen = GitMoreScreen(pr: nil, version: nil),
    encryption: EncryptionScreen? = nil,
    qrSignIn: QrSignInView? = nil,
    passkeySignIn: PasskeySignInView? = nil,
    providerSignIn: ProviderSignInView? = nil,
    continueInBrowser: String? = nil,
    lock: LockScreen = noLock,
    passcode: PasscodeSettingsScreen = noPasscode,
    recoveryPhrases: RecoveryPhrasesScreen = noPhrases,
    send: SendScreen = noSends,
    receive: ReceiveScreen = noReceives,
    accounts: AccountsView = noAccounts,
    demo: Bool = false,
    tasks: TasksScreen = noTasks,
    teams: TeamsScreen = noTeams,
    boards: BoardsScreen = noBoards,
    projectPage: ProjectPageView? = nil,
    codes: CodesScreen = CodesScreen()
) -> AppView {
    // A test that only names the chosen project still gets a page to show it on.
    let known = projects + archivedProjects
    let standIn = selected.flatMap { id in known.contains { $0.id == id } ? nil : fixtureProject(id, "northwind-shop") }
    return AppView(
        auth: auth, hubConnected: true, systems: systems, systemsLoading: false, connection: connection,
        projects: projects, archivedProjects: archivedProjects,
        projectList: projectList ?? fixtureProjectList(projects, archived: archivedProjects),
        projectsLoading: false, selectedProject: selected,
        cliList: cliList ?? sampleClis(terminals, projects: projects, selected: selected), terminals: terminals,
        terminalsLoading: false, terminal: terminal, terminalProcesses: processes, git: git, status: status, dashboard: dashboard, vault: vault, deploy: deploy,
        cloudflare: cloudflare, monitoring: monitoring, errors: errors, pipelines: pipelines, account: account,
        notifications: notifications,
        remote: remote, phoneFingerprint: nil,
        busy: false, notice: notice, confirm: confirm, error: error, showIntro: showIntro, appVersion: appVersion, studio: studio, gitTools: gitTools, autoFix: autoFix, prompts: prompts, studioTools: studioTools, gitMore: gitMore, encryption: encryption, qrSignIn: qrSignIn,
        passkeySignIn: passkeySignIn, providerSignIn: providerSignIn, continueInBrowser: continueInBrowser,
        lock: lock, passcode: passcode, recoveryPhrases: recoveryPhrases, send: send, receive: receive,
        accounts: accounts, demo: demo, tasks: tasks, teams: teams, boards: boards,
        projectPage: projectPage
            ?? projectPageSample(
                projects: known + (standIn.map { [$0] } ?? []), terminals: terminals, selectedProject: selected),
        codes: codes)
}

/// A project as the core sends it, with what a test does not care about left plain.
func fixtureProject(
    _ id: String, _ name: String, tags: [String] = [], pinned: Bool = false, hasRepository: Bool = true,
    iconBgColor: String? = nil, iconColor: String? = nil, ci: ProjectCiView? = nil, description: String = "",
    agentType: String = "claude-code", agentLabel: String = "Claude Code", archived: Bool = false,
    icon: String? = nil
) -> ProjectView {
    ProjectView(
        id: id, name: name, tags: tags, pinned: pinned, hasRepository: hasRepository, iconBgColor: iconBgColor,
        iconColor: iconColor, ci: ci, description: description,
        detail: description.isEmpty ? (tags.isEmpty ? nil : tags.joined(separator: ", ")) : description,
        agentType: agentType, agentLabel: agentLabel, archived: archived, icon: icon)
}

/// The Projects screen with nothing searched for, as the core draws it.
func fixtureProjectList(
    _ projects: [ProjectView], archived: [ProjectView] = [], showArchived: Bool = false, query: String = "",
    agents: [ProjectAgentView] = [], agent: String? = nil, noMatch: String? = nil, moving: [String] = []
) -> ProjectListView {
    let pile = showArchived ? archived : projects
    let shown = noMatch != nil ? [] : pile.filter { agent == nil || $0.agentType == agent }
    let count: String? =
        pile.isEmpty
        ? nil
        : shown.count == pile.count ? "\(pile.count) project\(pile.count == 1 ? "" : "s")" : "\(shown.count) of \(pile.count)"
    return ProjectListView(
        query: query, archived: showArchived, archivedCount: UInt32(archived.count), agents: agents, agent: agent,
        pinned: shown.filter(\.pinned), others: shown.filter { !$0.pinned }, countLabel: count, noMatch: noMatch,
        moving: moving)
}

/// The moment the screen tests look at the list from, so "5m ago" never changes.
let fixedNow: Int64 = 1_800_000_000_000

/// The CLIs screen as the core draws it, at `fixedNow`.
func sampleClis(
    _ terminals: [TerminalItem], projects: [ProjectView] = [], selected: String? = nil, query: String = "",
    filter: CliFilter = .all, sort: CliSort = .status
) -> CliListView {
    cliListSample(
        terminals: terminals, projects: projects, selectedProject: selected, query: query, filter: filter, sort: sort,
        nowMs: fixedNow)
}

/// The Tasks section with nothing loaded (E124).
let noTasks = TasksScreen(
    overview: nil, tasks: [], loading: false, openTask: nil, detail: nil, recordsKind: nil, records: [],
    split: TaskSplitView(
        running: false, planOnly: false, summary: nil, entries: [], extras: nil, error: nil, questions: [],
        answered: []))

/// The demo's boards on one fixed day, as the core draws them on both phones (E144).
func sampleBoards(
    place: BoardsPlace = .home, board: BoardViewKind? = nil, panel: BoardPanel? = nil, editor: Bool = false,
    card: Bool = false
) -> BoardsScreen {
    demoBoardsSample(sample: BoardSample(place: place, board: board, panel: panel, editor: editor, card: card))
}

let noTeams: TeamsScreen = demoTeamsSample(sample: .empty)

let noBoards: BoardsScreen = {
    var screen = sampleBoards()
    screen.sections = []
    screen.work = nil
    screen.teams = []
    screen.templates = []
    return screen
}()

/// Nothing sent to the phone, and it takes files once it knows where (E114).
let noReceives = ReceiveScreen(
    enabled: true, autoAccept: false, ready: true, offers: [], batches: [], active: 0, progressLabel: nil,
    progressPercent: 0)

/// The Send files screen with nothing sent (E113).
let noSends = SendScreen(
    targets: [], batches: [], error: nil, active: 0, progressLabel: nil, progressPercent: 0)

/// The recovery phrases screen with nothing scanned (E108).
let noPhrases = RecoveryPhrasesScreen(
    items: [], revealed: nil, biometric: nil, confirmDelete: nil, notice: nil, error: nil)

/// Draws a state at a phone's size and writes it where the comparison with Android looks.
@MainActor
func renderSnapshot(
    _ view: AppView, _ name: String, tab: String = "systems", dark: Bool = true, intents: AppIntents = AppIntents()
) throws {
    let root = RunovaTheme(dark: dark) {
        AppRoot(view: view, tab: .constant(tab), intents: intents)
    }
    try renderSnapshot(root, name)
}

/// Draws any view, still, at a phone's size and writes it where the comparison with Android looks.
@MainActor
func renderSnapshot<Content: View>(_ content: Content, _ name: String) throws {
    let root = content.environment(\.runovaMotion, false)
    let controller = UIHostingController(rootView: root.ignoresSafeArea())
    let bounds = CGRect(x: 0, y: 0, width: 390, height: 844)
    let window = UIWindow(frame: bounds)
    window.rootViewController = controller
    window.isHidden = false
    controller.view.frame = bounds
    controller.view.layoutIfNeeded()
    let format = UIGraphicsImageRendererFormat()
    format.scale = 3
    let image = UIGraphicsImageRenderer(bounds: bounds, format: format).image { _ in
        controller.view.drawHierarchy(in: bounds, afterScreenUpdates: true)
    }
    let folder = ProcessInfo.processInfo.environment["SNAPSHOT_OUTPUT"] ?? NSTemporaryDirectory()
    try FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
    try XCTUnwrap(image.pngData())
        .write(to: URL(fileURLWithPath: folder).appendingPathComponent("\(name).png"))
}
