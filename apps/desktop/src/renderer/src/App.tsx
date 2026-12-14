import { QueryClientProvider } from '@tanstack/react-query';
import { lazy, Suspense, useEffect } from 'react';
import {
  HashRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useSearchParams,
} from 'react-router-dom';
import { Toaster, toast } from 'sonner';
import { AiAccessApprovalHost } from './components/aiAccess/AiAccessApprovalHost';
import { ConfirmDialogHost } from './components/ConfirmDialog';
import { CloneJobNotifier } from './components/clone/CloneJobNotifier';
import { StopContainersDialogHost } from './components/docker/StopContainersDialog';
import { ErrorBoundary } from './components/ErrorBoundary';
import { WritingMenuHost } from './components/grammar/WritingMenuHost';
import { AppShell } from './components/layout/AppShell';
import DesktopPetRoute from './components/pet/DesktopPetRoute';
import PromptBuildWidgetRoute from './components/projects/PromptBuildWidgetRoute';
import { RunProposalHost } from './components/projects/RunProposalHost';
import { QuitConfirmation } from './components/QuitConfirmation';
import { RelayBoardHost } from './components/relay/RelayBoard';
import { RelayPlanHost } from './components/relay/RelayPlanHost';
import { RelayProposalHost } from './components/relay/RelayProposalHost';
import { HostBarRoute } from './components/remote/anywhere/HostBarRoute';
import { IncomingRequestRoute } from './components/remote/anywhere/IncomingRequestRoute';
import { HostKeyChangedDialogHost } from './components/remote/HostKeyChangedDialog';
import RemoteSessionRoute from './components/remote/RemoteSessionRoute';
import { FileSendToasts } from './components/remote/send/FileSendToasts';
import { IncomingFilesRoute } from './components/remote/send/IncomingFilesRoute';
import { ImageViewerHost } from './components/terminal/ImageViewerHost';
import { AI_CLIS_ROUTE } from './components/tools/aiClis/route';
import { DISK_CLEANUP_ROUTE } from './components/tools/diskCleanup/route';
import { MCP_TAB } from './components/tools/mcp/route';
import { UpdateManager } from './components/UpdateManager';
import { TooltipProvider } from './components/ui/tooltip';
import WidgetRoute from './components/usage/WidgetRoute';
import WorkspaceRoute from './components/workspace/WorkspaceRoute';
import { useAiAccessDataSync } from './hooks/useAiAccessDataSync';
import { initAnywhereLinks } from './lib/anywhere/linkPeer';
import { useIsDarkMode } from './lib/chartColors';
import { installToastHistoryCapture } from './lib/toastHistory';
import AccountPage from './pages/AccountPage';
import AndroidPage from './pages/AndroidPage';
import AskAiPage from './pages/AskAiPage';
import DashboardPage from './pages/DashboardPage';
import DockerPage from './pages/DockerPage';
import HelpPage from './pages/HelpPage';
import PipelinesPage from './pages/PipelinesPage';
import ProjectDetailPage from './pages/ProjectDetailPage';
import ProjectsPage from './pages/ProjectsPage';
import PromptBuilderPage from './pages/PromptBuilderPage';
import PromptHistoryPage from './pages/PromptHistoryPage';
import RemoteFileManagerPage from './pages/RemoteFileManagerPage';
import RemotePage from './pages/RemotePage';
import SettingsPage from './pages/SettingsPage';
import ToolsPage from './pages/ToolsPage';
import UsagePage from './pages/UsagePage';
import VaultPage from './pages/VaultPage';
import { queryClient } from './queryClient';
import { initAnywhere } from './stores/anywhereStore';
import { initDefaultCli } from './stores/cliStore';
import { initCloneJobs } from './stores/cloneJobsStore';
import { initDashboardLayout } from './stores/dashboardLayoutStore';
import { initFileSend } from './stores/fileSendStore';
import { initPingTargets } from './stores/pingTargetsStore';
import { initRemote } from './stores/remoteStore';
import { initTerminalAppearance } from './stores/terminalAppearanceStore';
import { initTheme } from './stores/themeStore';
import { initUpdateStatusListener } from './stores/updateStore';

installToastHistoryCapture();

/** Skills ships a large offline catalog; keep it out of the main chunk until this route opens. */
const SkillsPage = lazy(() => import('./pages/SkillsPage'));
const ApiClientPage = lazy(() => import('./pages/ApiClientPage'));
/** Deploy is a large section that most sessions never open, so it loads on first visit. */
const DeployPage = lazy(() => import('./pages/DeployPage'));
/** Health checks (E22) load on first visit, like Deploy. */
const HealthPage = lazy(() => import('./pages/HealthPage'));
/** Boards bring their five views and the drag library; only people who open them pay for those. */
const BoardsPage = lazy(() => import('./pages/BoardsPage'));
/** Mail brings the whole panel of a mail server. */
const MailPage = lazy(() => import('./pages/MailPage'));
/** Teams of agents (E150), loaded on first visit. */
const OrchestratorPage = lazy(() => import('./pages/OrchestratorPage'));
const StudioPage = lazy(() => import('./pages/StudioPage'));
/** Carries the IronRDP WebAssembly engine, which only Remote Desktop session windows need. */
const RdpSessionRoute = lazy(() => import('./components/rdp/RdpSessionRoute'));
/** The SFTP file manager for saved SSH servers (E25), loaded on first visit. */
const SshFilesPage = lazy(() => import('./pages/SshFilesPage'));
/** The same file manager popped out into a window of its own. */
const SftpWindowRoute = lazy(() => import('./components/sftp/SftpWindowRoute'));

/* Glass toasts: richColors is off on purpose. It paints an opaque per-type
   background that would defeat the frosted surface. The type accents live in
   index.css under .toaster-glass instead. */
/**
 * Sends a retired page on to its tab of Dev Tools, keeping the rest of its query (such as the
 * project an MCP link picked), so old links and saved routes still land where they meant to.
 */
function ToDevToolsTab({ tab }: { tab: string }): React.JSX.Element {
  const [params] = useSearchParams();
  const next = new URLSearchParams(params);
  next.set('tab', tab);
  return <Navigate to={`/tools?${next.toString()}`} replace />;
}

function AppToaster(): React.JSX.Element {
  const isDark = useIsDarkMode();
  return (
    <Toaster
      theme={isDark ? 'dark' : 'light'}
      className="toaster-glass"
      position="bottom-right"
      gap={12}
      closeButton
    />
  );
}

function isStandalonePath(pathname: string): boolean {
  return (
    pathname.startsWith('/widget') ||
    pathname === '/desktop-pet' ||
    pathname === '/remote-session' ||
    pathname === '/anywhere-request' ||
    pathname === '/anywhere-bar' ||
    pathname === '/incoming-files' ||
    pathname === '/rdp-session' ||
    pathname === '/sftp-window'
  );
}

/** AI access (E46): asks about what agents want to do and refreshes what they changed. */
function AiAccessChrome(): React.JSX.Element | null {
  useAiAccessDataSync();
  return <AiAccessApprovalHost />;
}

function AppChrome(): React.JSX.Element | null {
  const { pathname } = useLocation();
  if (isStandalonePath(pathname)) return null;
  return (
    <>
      <AppToaster />
      <ConfirmDialogHost />
      <AiAccessChrome />
      <RunProposalHost />
      <RelayBoardHost />
      <RelayPlanHost />
      <RelayProposalHost />
      <StopContainersDialogHost />
      <HostKeyChangedDialogHost />
      <QuitConfirmation />
      <FileSendToasts />
      <CloneJobNotifier />
      <ImageViewerHost />
      <UpdateManager />
    </>
  );
}

export default function App(): React.JSX.Element {
  useEffect(() => {
    void initTheme();
    void initDefaultCli();
    void initTerminalAppearance();
    void initPingTargets();
    void initDashboardLayout();
    initRemote();
    // Runova Anywhere (E61): every window follows its state; only the main window is ever asked
    // to carry a link, since main sends link events to that window alone.
    const stopAnywhere = initAnywhere();
    const stopAnywhereLinks = initAnywhereLinks();
    // Sending files (E112): the main window and the incoming files window follow the same state.
    const stopFileSend = initFileSend();
    // Background clones (New Project, Clone from GitHub) run in main and outlive any page.
    const stopCloneJobs = initCloneJobs();
    // Usage threshold alerts prefer an OS notification; main only falls back
    // to this event when the platform has none to show. The OS notification's own
    // click already opens Usage there, so this toast gets the same shortcut.
    const unsubscribeThresholdAlert = window.runova.usage.onThresholdAlert(
      ({ title, body, providerId }) => {
        toast.warning(title, {
          description: body,
          action: {
            label: 'View',
            onClick: () => {
              window.location.hash = `#/usage?provider=${encodeURIComponent(providerId)}`;
            },
          },
        });
      },
    );
    const unsubscribeUpdateStatus = initUpdateStatusListener();
    return () => {
      unsubscribeThresholdAlert();
      unsubscribeUpdateStatus();
      stopAnywhere();
      stopAnywhereLinks();
      stopFileSend();
      stopCloneJobs();
    };
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider delayDuration={300} skipDelayDuration={100}>
        {/* Outermost net: covers the shell itself and the standalone widget
            windows, so no failure can leave the window blank. */}
        <ErrorBoundary>
          <HashRouter>
            <Routes>
              {/* Floating desktop widget windows render standalone, outside the app shell. */}
              <Route path="widget/:id" element={<WidgetRoute />} />
              <Route path="widget/prompt-build/:id" element={<PromptBuildWidgetRoute />} />
              <Route path="desktop-pet" element={<DesktopPetRoute />} />
              <Route path="remote-session" element={<RemoteSessionRoute />} />
              <Route path="anywhere-request" element={<IncomingRequestRoute />} />
              <Route path="anywhere-bar" element={<HostBarRoute />} />
              <Route path="incoming-files" element={<IncomingFilesRoute />} />
              <Route
                path="rdp-session"
                element={
                  <Suspense fallback={<div className="h-screen w-screen bg-background" />}>
                    <RdpSessionRoute />
                  </Suspense>
                }
              />
              <Route
                path="sftp-window"
                element={
                  <Suspense fallback={<div className="h-screen w-screen bg-background" />}>
                    <SftpWindowRoute />
                  </Suspense>
                }
              />
              <Route element={<AppShell />}>
                <Route index element={<DashboardPage />} />
                {/* The CLI manager, Disk Cleanup and MCP Servers are tabs of Dev Tools now; old
                    links and saved routes land there. */}
                <Route path="cli-manager" element={<Navigate to={AI_CLIS_ROUTE} replace />} />
                <Route path="cleanup" element={<Navigate to={DISK_CLEANUP_ROUTE} replace />} />
                <Route path="mcp" element={<ToDevToolsTab tab={MCP_TAB} />} />
                <Route path="prompt-builder" element={<PromptBuilderPage />} />
                <Route path="prompt-history" element={<PromptHistoryPage />} />
                <Route path="projects" element={<ProjectsPage />} />
                <Route path="projects/:projectId" element={<ProjectDetailPage />} />
                <Route path="workspace" element={<WorkspaceRoute />} />
                <Route path="workspace/:projectId" element={<WorkspaceRoute />} />
                <Route path="pipelines" element={<PipelinesPage />} />
                <Route path="notifications" element={<Navigate to="/pipelines" replace />} />
                <Route
                  path="deploy"
                  element={
                    <Suspense
                      fallback={
                        <div className="p-6 text-sm text-muted-foreground">Loading Deploy…</div>
                      }
                    >
                      <DeployPage />
                    </Suspense>
                  }
                />
                {['studio', 'studio/:videoId'].map((path) => (
                  <Route
                    key={path}
                    path={path}
                    element={
                      <Suspense
                        fallback={
                          <div className="p-6 text-sm text-muted-foreground">Loading Studio…</div>
                        }
                      >
                        <StudioPage />
                      </Suspense>
                    }
                  />
                ))}
                <Route
                  path="monitoring"
                  element={
                    <Suspense
                      fallback={
                        <div className="p-6 text-sm text-muted-foreground">Loading Monitoring…</div>
                      }
                    >
                      <HealthPage />
                    </Suspense>
                  }
                />
                <Route
                  path="deploy/cloudflare"
                  element={<Navigate to="/deploy?cloudflare=1" replace />}
                />
                <Route
                  path="deploy/recaptcha"
                  element={<Navigate to="/deploy?recaptcha=1" replace />}
                />
                <Route
                  path="skills"
                  element={
                    <Suspense
                      fallback={
                        <div className="p-6 text-sm text-muted-foreground">Loading skills…</div>
                      }
                    >
                      <SkillsPage />
                    </Suspense>
                  }
                />
                <Route
                  path="api-client"
                  element={
                    <Suspense
                      fallback={
                        <div className="p-6 text-sm text-muted-foreground">Loading API Client…</div>
                      }
                    >
                      <ApiClientPage />
                    </Suspense>
                  }
                />
                <Route
                  path="boards/*"
                  element={
                    <Suspense
                      fallback={
                        <div className="p-6 text-sm text-muted-foreground">Loading Boards…</div>
                      }
                    >
                      <BoardsPage />
                    </Suspense>
                  }
                />
                <Route
                  path="mail/*"
                  element={
                    <Suspense
                      fallback={
                        <div className="p-6 text-sm text-muted-foreground">Loading Mail…</div>
                      }
                    >
                      <MailPage />
                    </Suspense>
                  }
                />
                <Route
                  path="orchestrator"
                  element={
                    <Suspense
                      fallback={
                        <div className="p-6 text-sm text-muted-foreground">
                          Loading Orchestrator…
                        </div>
                      }
                    >
                      <OrchestratorPage />
                    </Suspense>
                  }
                />
                <Route path="tools" element={<ToolsPage />} />
                <Route path="docker" element={<DockerPage />} />
                <Route path="android" element={<AndroidPage />} />
                <Route path="vault" element={<VaultPage />} />
                <Route path="usage" element={<UsagePage />} />
                <Route path="ask-ai" element={<AskAiPage />} />
                <Route path="remote" element={<RemotePage />} />
                <Route path="remote-files" element={<RemoteFileManagerPage />} />
                <Route
                  path="ssh-files/:serverId"
                  element={
                    <Suspense
                      fallback={
                        <div className="p-6 text-sm text-muted-foreground">Loading files…</div>
                      }
                    >
                      <SshFilesPage />
                    </Suspense>
                  }
                />
                <Route path="account" element={<AccountPage />} />
                <Route path="settings" element={<SettingsPage />} />
                <Route path="help" element={<HelpPage />} />
                <Route path="help/:slug" element={<HelpPage />} />
              </Route>
            </Routes>
            <AppChrome />
            {/* Outside AppChrome on purpose: the standalone widget windows have
                text boxes too, and they should get the same writing menu. */}
            <WritingMenuHost />
          </HashRouter>
        </ErrorBoundary>
      </TooltipProvider>
    </QueryClientProvider>
  );
}
