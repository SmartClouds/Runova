import SwiftUI

let deviceTabs = [
    TabItem(id: "projects", title: "Projects", icon: RunovaIcons.folder),
    TabItem(id: "clis", title: "CLIs", icon: RunovaIcons.terminal),
    TabItem(id: "git", title: "Git", icon: RunovaIcons.git),
    TabItem(id: "status", title: "Status", icon: RunovaIcons.monitoring),
    TabItem(id: "more", title: "More", icon: RunovaIcons.more),
]

/// Reached from More, so the bar stays at five.
private let moreSections = [
    TabItem(id: "studio", title: "Studio", icon: RunovaIcons.studio),
    TabItem(id: "prompts", title: "Prompt Builder", icon: RunovaIcons.sparkles),
    TabItem(id: "tasks", title: "Tasks", icon: RunovaIcons.doneAll),
    TabItem(id: "teams", title: "Teams", icon: RunovaIcons.team),
    TabItem(id: "boards", title: "Boards", icon: RunovaIcons.boards),
    TabItem(id: "vault", title: "Vault", icon: RunovaIcons.vault),
    TabItem(id: "deploy", title: "Deploy", icon: RunovaIcons.deploy),
    TabItem(id: "cloudflare", title: "Cloudflare", icon: RunovaIcons.cloud),
    TabItem(id: "monitoring", title: "Monitoring", icon: RunovaIcons.monitoring),
    TabItem(id: "pipelines", title: "Pipelines", icon: RunovaIcons.pipelines),
    TabItem(id: "notifications", title: "Notifications", icon: RunovaIcons.notifications),
    TabItem(id: "remote", title: "Remote", icon: RunovaIcons.remote),
]

struct DeviceShell: View {
    let view: AppView
    let connection: ConnectionView
    @Binding var tab: String
    let intents: AppIntents

    private var section: String { (deviceTabs + moreSections).first { $0.id == tab }?.id ?? "projects" }
    private var openMonitor: MonitorView? {
        (view.monitoring.local + view.monitoring.cloud).first { $0.id == view.monitoring.open }
    }

    private var onShow: Section? {
        guard view.terminal == nil else { return nil }
        switch section {
        case "clis": return .clis
        case "git": return .git
        case "status": return .status
        case "vault": return .vault
        case "deploy": return .deploy
        case "cloudflare": return .cloudflare
        case "monitoring": return .monitoring
        case "pipelines": return .pipelines
        case "projects": return .projects
        case "notifications": return .notifications
        case "studio": return .studio
        case "prompts": return .prompts
        case "tasks": return .tasks
        case "teams": return .teams
        case "boards": return .boards
        default: return nil
        }
    }

    var body: some View {
        Group {
            if let terminal = view.terminal {
                TerminalScreen(
                    terminal: terminal, processes: view.terminalProcesses, error: view.error, intents: intents)
            } else if section == "studio", let composer = view.studio.composer {
                StudioComposerScreen(composer: composer, busy: view.busy, error: view.error, intents: intents.studio)
            } else if section == "studio", let timeline = view.studioTools.timeline {
                StudioTimelineScreen(timeline: timeline, error: view.error, intents: intents.studio)
            } else if section == "studio", let video = view.studio.video {
                StudioVideoScreen(
                    video: video, busy: view.busy, error: view.error, notice: view.notice, tools: view.studioTools,
                    intents: intents.studio)
            } else if section == "tasks", let detail = view.tasks.detail {
                TaskDetailScreen(detail: detail, busy: view.busy, intents: intents.tasks)
            } else if section == "teams", openTeamPage(view.teams) != nil {
                TeamsOverlay(view: view, intents: intents.teams)
            } else if let pr = view.gitMore.pr {
                PrScreen(pr: pr, intents: intents.git)
            } else if let tags = view.gitTools.tags {
                TagsScreen(tags: tags, error: view.error, version: view.gitMore.version, intents: intents.git)
            } else if let diff = view.git.diff {
                DiffScreen(diff: diff, intents: intents.git)
            } else if view.git.branchesOpen {
                BranchesScreen(git: view.git, intents: intents.git)
            } else if let provider = view.status.providers.first(where: { $0.providerId == view.status.detail }) {
                ProviderScreen(provider: provider, intents: intents.status)
            } else if let entry = view.vault.entries.first(where: { $0.id == view.vault.openEntry }) {
                VaultEntryScreen(entry: entry, revealed: view.vault.revealed, intents: intents.vault)
            } else if let logs = view.deploy.logs {
                LogsScreen(logs: logs, intents: intents.deploy)
            } else if let traffic = view.deploy.traffic {
                TrafficOverlay(traffic: traffic, error: view.error, intents: intents.deploy.traffic)
            } else if let ssh = view.deploy.ssh {
                SshOverlay(ssh: ssh, error: view.error, intents: intents.deploy.ssh)
            } else if let processes = view.deploy.processes {
                ProcessEvidenceOverlay(screen: processes, error: view.error, intents: intents.deploy.processes)
            } else if let server = view.deploy.server {
                ServerScreen(server: server, error: view.error, intents: intents.deploy)
            } else if section == "cloudflare", CloudflareOverlay.shows(view) {
                CloudflareOverlay(view: view, intents: intents.cloudflare)
            } else if section == "monitoring", let detail = view.errors.detail {
                IssueDetailPage(detail: detail, error: view.error, intents: intents.monitoring)
            } else if section == "monitoring", view.errors.open {
                IssueListPage(screen: view.errors, error: view.error, intents: intents.monitoring)
            } else if section == "monitoring", let monitor = openMonitor {
                MonitorScreen(monitor: monitor, intents: intents.monitoring)
            } else if let form = view.pipelines.dispatchForm {
                DispatchForm(
                    form: form, runLabel: view.pipelines.status?.dispatchLabel ?? "Run workflow",
                    intents: intents.pipelines)
            } else if let log = view.pipelines.log {
                JobLogScreen(log: log, intents: intents.pipelines)
            } else if let run = view.pipelines.run {
                RunScreen(run: run, intents: intents.pipelines)
            } else {
                VStack(alignment: .leading, spacing: 0) {
                    DeviceTopBar(connection: connection, intents: intents)
                    RunovaIsland {
                        Group {
                            switch section {
                            case "clis": ClisScreen(view: view, intents: intents)
                            case "git":
                                VStack(alignment: .leading, spacing: 0) {
                                    GitChangesScreen(view: view, intents: intents.git)
                                        .frame(maxHeight: .infinity, alignment: .top)
                                    if let error = view.error { ErrorLine(message: error) }
                                }
                            case "status": StatusTab(view: view, intents: intents.status)
                            case "vault":
                                VStack(alignment: .leading, spacing: 0) {
                                    VaultTab(view: view, intents: intents.vault)
                                        .frame(maxHeight: .infinity, alignment: .top)
                                    if let error = view.error { ErrorLine(message: error) }
                                }
                            case "deploy": DeployTab(view: view, intents: intents.deploy)
                            case "cloudflare": CloudflareTabView(view: view, intents: intents.cloudflare)
                            case "studio": StudioTab(view: view, intents: intents.studio)
                            case "prompts": PromptsTab(view: view, intents: intents.prompts)
                            case "tasks":
                                VStack(alignment: .leading, spacing: 0) {
                                    TasksTab(view: view, intents: intents.tasks)
                                        .frame(maxHeight: .infinity, alignment: .top)
                                    if let error = view.error { ErrorLine(message: error) }
                                }
                            case "teams":
                                VStack(alignment: .leading, spacing: 0) {
                                    TeamsTab(view: view, intents: intents.teams)
                                        .frame(maxHeight: .infinity, alignment: .top)
                                    if let error = view.error { ErrorLine(message: error) }
                                }
                            case "boards": BoardsTab(view: view, intents: intents.boards, withTitle: false)
                            case "monitoring": MonitoringTab(view: view, intents: intents.monitoring)
                            case "pipelines":
                                VStack(alignment: .leading, spacing: 0) {
                                    PipelinesTab(view: view, intents: intents.pipelines)
                                        .frame(maxHeight: .infinity, alignment: .top)
                                    if let error = view.error { ErrorLine(message: error) }
                                }
                            case "notifications":
                                InboxTab(view: view, intents: intents.notifications, tab: $tab, showTitle: false)
                            case "remote": RemoteTab(connection: connection, intents: intents.remote)
                            case "more": MoreScreen(tab: $tab, onForget: intents.forgetThisPhone, onAbout: intents.openAbout)
                            default: ProjectsScreen(view: view, intents: intents, tab: $tab)
                            }
                        }
                        .frame(maxHeight: .infinity, alignment: .top)
                        if let notice = view.notice {
                            NoticeBar(message: notice, onDismiss: intents.dismissNotice)
                        }
                    }
                    RunovaBottomBar(
                        tabs: deviceTabs, selected: moreSections.contains { $0.id == section } ? "more" : section
                    ) { tab = $0 }
                }
            }
        }
        .accessibilityHidden(boardsTakeTheScreen(view))
        .overlay {
            if boardsTakeTheScreen(view) { BoardsOverlay(view: view, intents: intents.boards) }
        }
        .onAppear { intents.openSection(onShow) }
        .onChange(of: onShow) { intents.openSection($0) }
        .onDisappear { intents.openSection(nil) }
    }
}

private struct MoreScreen: View {
    @Binding var tab: String
    let onForget: () -> Void
    let onAbout: () -> Void

    var body: some View {
        ScrollView {
            VStack(spacing: 0) {
                ForEach(moreSections) { item in
                    Button {
                        tab = item.id
                    } label: {
                        RunovaListRow(title: item.title, detail: nil, icon: item.icon).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
                Button(action: onForget) {
                    RunovaListRow(title: "Forget this phone", detail: nil, icon: RunovaIcons.shield)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                RunovaListRow(title: "About Runova", icon: RunovaIcons.info, onTap: onAbout)
            }
            .padding(16)
        }
    }
}

private struct NoticeBar: View {
    let message: String
    let onDismiss: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: onDismiss) {
            RunovaText(message, style: RunovaType.small, color: palette.foreground)
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(palette.secondary)
        }
        .buttonStyle(.plain)
    }
}

private struct DeviceTopBar: View {
    let connection: ConnectionView
    let intents: AppIntents

    @Environment(\.palette) private var palette

    var body: some View {
        RunovaTopBar(
            title: connection.systemName, subtitle: connection.safetyCode.map { "Safety code \($0)" },
            onBack: intents.disconnect
        ) {
            RunovaBadge(
                text: connection.direct == true ? "Direct" : "Relay",
                tone: connection.direct == true ? .primary : .warning, dot: true
            )
            .padding(.trailing, 8)
        }
    }
}
