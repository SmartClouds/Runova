import {
  ENVIRONMENT_KIND_LABELS,
  ENVIRONMENT_KINDS,
  type EnvironmentKind,
  type Project,
} from '@runova/core';
import type { EnvCredentialSummary, EnvFileSummary, ProjectEnvironment } from '@shared/apiTypes';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import {
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  FileText,
  FolderOpen,
  History,
  Key,
  Link,
  LinkOff,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from '@/components/icons';
import { SectionEmptyState } from '@/components/projects/ProjectDetailChrome';
import { ServersVaultControls } from '@/components/remote/ServersVaultControls';
import { SshVaultUnlockDialog } from '@/components/remote/SshVaultUnlockDialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { useProjectUiState } from '@/hooks/useProjectUiState';
import { queryKeys } from '@/lib/queryKeys';
import { timeAgo } from '@/lib/time';
import { cn } from '@/lib/utils';
import { confirmDialog } from '@/stores/confirmStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { EnvCredentialDialog } from './EnvCredentialDialog';
import { EnvFileDialog } from './EnvFileDialog';
import { EnvFileHistoryDialog } from './EnvFileHistoryDialog';
import { EnvFileLinkStatus, linkedFilePath } from './EnvFileLinkStatus';
import { EnvironmentFormDialog } from './EnvironmentFormDialog';
import { EnvironmentKindBadge, EnvironmentKindDot } from './EnvironmentKindBadge';
import { ImportEnvFilesDialog } from './ImportEnvFilesDialog';
import { ipcErrorMessage } from './ipcError';
import { LinkEnvFileDialog } from './LinkEnvFileDialog';

/** How long a row stays lit after its linked file changed on disk. */
const LIVE_UPDATE_HIGHLIGHT_MS = 2400;

function updatedLabel(updatedAt: number): string {
  return `updated ${timeAgo(new Date(updatedAt).toISOString())}`;
}

function fileDetails(file: EnvFileSummary): string {
  const parts = [
    `${file.keyCount} ${file.keyCount === 1 ? 'key' : 'keys'}`,
    file.origin === 'fileChanged'
      ? `updated from the file ${timeAgo(new Date(file.updatedAt).toISOString())}`
      : updatedLabel(file.updatedAt),
  ];
  if (file.versionCount > 0) {
    parts.push(`${file.versionCount} earlier ${file.versionCount === 1 ? 'version' : 'versions'}`);
  }
  return parts.join(' · ');
}

function AddEnvironmentMenu({
  onPick,
  size = 'sm',
}: {
  onPick: (kind: EnvironmentKind) => void;
  size?: 'sm' | 'default';
}): React.JSX.Element {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size={size}>
          <Plus className="h-3.5 w-3.5" /> Add environment <ChevronDown className="h-3 w-3" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {ENVIRONMENT_KINDS.filter((kind) => kind !== 'custom').map((kind) => (
          <DropdownMenuItem key={kind} onSelect={() => onPick(kind)}>
            <EnvironmentKindDot kind={kind} /> {ENVIRONMENT_KIND_LABELS[kind]}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => onPick('custom')}>Custom...</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function IconAction({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <SimpleTooltip label={label}>
      <Button size="icon" variant="ghost" onClick={onClick} disabled={disabled} aria-label={label}>
        {children}
      </Button>
    </SimpleTooltip>
  );
}

/** What can be done with a linked file: read it, find it, point the link elsewhere, or drop it. */
function LinkedFileMenu({
  onOpen,
  onReveal,
  onOpenInEditor,
  onRelink,
  onUnlink,
}: {
  onOpen: () => void;
  onReveal: () => void;
  onOpenInEditor: () => void;
  onRelink: () => void;
  onUnlink: () => void;
}): React.JSX.Element {
  return (
    <DropdownMenu>
      <SimpleTooltip label="Linked file">
        <DropdownMenuTrigger asChild>
          <Button size="icon" variant="ghost" aria-label="Linked file">
            <Link className="h-3.5 w-3.5 text-primary" />
          </Button>
        </DropdownMenuTrigger>
      </SimpleTooltip>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={onOpen}>
          <FileText className="h-3.5 w-3.5" /> Open file
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onReveal}>
          <FolderOpen className="h-3.5 w-3.5" /> Show in folder
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onOpenInEditor}>
          <ExternalLink className="h-3.5 w-3.5" /> Open in VS Code
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onRelink}>
          <Link className="h-3.5 w-3.5" /> Link a different file
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onUnlink}>
          <LinkOff className="h-3.5 w-3.5" /> Unlink
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function EnvironmentsTab({ project }: { project: Project }): React.JSX.Element {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useProjectUiState<string | null>(
    'environments.selectedId',
    null,
  );

  const [environmentDialog, setEnvironmentDialog] = useState<{
    open: boolean;
    initial?: ProjectEnvironment;
    kind?: EnvironmentKind;
  }>({ open: false });
  const [fileDialog, setFileDialog] = useState<{ open: boolean; file?: EnvFileSummary }>({
    open: false,
  });
  // By id, so the dialog sees the file as the latest list has it (after a restore, say).
  const [historyDialog, setHistoryDialog] = useState<{ open: boolean; fileId?: string }>({
    open: false,
  });
  const [credentialDialog, setCredentialDialog] = useState<{
    open: boolean;
    credential?: EnvCredentialSummary;
  }>({ open: false });
  // By id, like the history, so the dialog keeps its file across a refetch.
  const [linkDialog, setLinkDialog] = useState<{ open: boolean; fileId?: string }>({
    open: false,
  });
  const [importOpen, setImportOpen] = useState(false);
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [unlockMode, setUnlockMode] = useState<'unlock' | 'set'>('unlock');
  const [afterUnlock, setAfterUnlock] = useState<(() => void) | null>(null);

  const environmentsQuery = useQuery({
    queryKey: queryKeys.projectEnvironments(project.id),
    queryFn: () => window.runova.environments.list(project.id),
  });
  const environments = environmentsQuery.data ?? [];
  const selected = environments.find((e) => e.id === selectedId) ?? environments[0];
  const historyFile = selected?.files.find((file) => file.id === historyDialog.fileId);
  const linkFile = selected?.files.find((file) => file.id === linkDialog.fileId);

  function refresh(): void {
    void queryClient.invalidateQueries({ queryKey: queryKeys.projectEnvironments(project.id) });
  }

  // A linked file that changes on disk changes the saved copy without anyone clicking here.
  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh only reads the project id
  useEffect(
    () =>
      window.runova.environments.onChanged(({ projectId }) => {
        if (projectId === project.id) refresh();
      }),
    [project.id],
  );

  // Rows updated from their file since the last list light up for a moment, so a change made in
  // another editor is noticed here. The first list lights nothing.
  const seenUpdates = useRef<Map<string, number> | null>(null);
  const [liveUpdated, setLiveUpdated] = useState<ReadonlySet<string>>(new Set());
  // One timer per lit row, kept apart from the list: a refetch in the meantime must not cut a
  // highlight short or leave it on for good.
  const highlightTimers = useRef(new Map<string, number>());
  useEffect(() => {
    if (!environmentsQuery.data) return;
    const files = environmentsQuery.data.flatMap((environment) => environment.files);
    const previous = seenUpdates.current;
    seenUpdates.current = new Map(files.map((file) => [file.id, file.updatedAt]));
    if (!previous) return;
    const fresh = files.filter(
      (file) =>
        file.origin === 'fileChanged' &&
        previous.has(file.id) &&
        (previous.get(file.id) ?? 0) < file.updatedAt,
    );
    for (const { id } of fresh) {
      window.clearTimeout(highlightTimers.current.get(id));
      highlightTimers.current.set(
        id,
        window.setTimeout(() => {
          highlightTimers.current.delete(id);
          setLiveUpdated((current) => new Set([...current].filter((one) => one !== id)));
        }, LIVE_UPDATE_HIGHLIGHT_MS),
      );
    }
    if (fresh.length > 0) {
      setLiveUpdated((current) => new Set([...current, ...fresh.map((file) => file.id)]));
    }
  }, [environmentsQuery.data]);
  useEffect(() => {
    const timers = highlightTimers.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
    };
  }, []);

  /** Runs `action` now, or after the user unlocks the vault when a passkey is set and locked. */
  async function withVault(action: () => void): Promise<void> {
    const status = await window.runova.ssh.vaultStatus();
    if (status.hasPasskey && !status.unlocked) {
      setAfterUnlock(() => action);
      setUnlockMode('unlock');
      setUnlockOpen(true);
      return;
    }
    action();
  }

  function handleUnlocked(): void {
    void queryClient.invalidateQueries({ queryKey: queryKeys.sshVaultStatus });
    afterUnlock?.();
    setAfterUnlock(null);
  }

  async function run(action: () => Promise<void>, fallback: string): Promise<void> {
    try {
      await action();
    } catch (error) {
      toast.error(ipcErrorMessage(error, fallback));
    }
  }

  async function removeEnvironment(environment: ProjectEnvironment): Promise<void> {
    const confirmed = await confirmDialog({
      title: `Delete "${environment.name}"?`,
      description: `Its ${environment.files.length} env file(s) and ${environment.credentials.length} credential(s) are deleted from Runova. Files in the project folder are not touched.`,
      confirmLabel: 'Delete',
      variant: 'destructive',
    });
    if (!confirmed) return;
    await run(async () => {
      await window.runova.environments.remove(environment.id);
      setSelectedId(null);
      refresh();
    }, 'Could not delete the environment.');
  }

  async function removeFile(environment: ProjectEnvironment, file: EnvFileSummary): Promise<void> {
    const confirmed = await confirmDialog({
      title: `Delete ${file.fileName} from ${environment.name}?`,
      description: 'The copy saved in Runova is deleted. The project folder is not touched.',
      confirmLabel: 'Delete',
      variant: 'destructive',
    });
    if (!confirmed) return;
    await run(async () => {
      await window.runova.environments.removeFile(environment.id, file.id);
      refresh();
    }, 'Could not delete the file.');
  }

  async function removeCredential(
    environment: ProjectEnvironment,
    credential: EnvCredentialSummary,
  ): Promise<void> {
    const confirmed = await confirmDialog({
      title: `Delete "${credential.label}"?`,
      description: 'The saved username, password and notes are deleted.',
      confirmLabel: 'Delete',
      variant: 'destructive',
    });
    if (!confirmed) return;
    await run(async () => {
      await window.runova.environments.removeCredential(environment.id, credential.id);
      refresh();
    }, 'Could not delete the credential.');
  }

  function copyFile(environment: ProjectEnvironment, file: EnvFileSummary): void {
    void withVault(() =>
      run(async () => {
        await window.runova.environments.copyFile(environment.id, file.id);
        toast.success(`${file.fileName} copied to the clipboard.`);
      }, 'Could not copy that file.'),
    );
  }

  function copySecret(environment: ProjectEnvironment, credential: EnvCredentialSummary): void {
    void withVault(() =>
      run(async () => {
        await window.runova.environments.copyCredentialSecret(environment.id, credential.id);
        toast.success('Password copied to the clipboard.');
      }, 'Could not copy the password.'),
    );
  }

  function unlinkFile(environment: ProjectEnvironment, file: EnvFileSummary): void {
    void run(async () => {
      await window.runova.environments.unlinkFile(environment.id, file.id);
      toast.success(`${file.fileName} no longer follows ${file.link?.path ?? 'its file'}.`);
      refresh();
    }, 'Could not unlink that file.');
  }

  /** Shows the linked file's contents in a file tab of the project's workspace. */
  function viewLinkedFile(path: string): void {
    const workspace = useWorkspaceStore.getState();
    workspace.openProject(project.id);
    workspace.openFile(project.id, linkedFilePath(project.folderPath, path), { pin: true });
    navigate(`/workspace/${project.id}`);
  }

  function openLinkedFile(path: string, how: 'reveal' | 'editor'): void {
    const absolute = linkedFilePath(project.folderPath, path);
    void run(
      () =>
        how === 'reveal'
          ? window.runova.explorer.revealInOs(project.id, absolute)
          : window.runova.shell.openInEditor(absolute),
      'Could not open that file.',
    );
  }

  function writeToFolder(environment: ProjectEnvironment, file: EnvFileSummary): void {
    void withVault(() =>
      run(async () => {
        let result = await window.runova.environments.writeToFolder(environment.id, file.id, false);
        if (result.status === 'exists') {
          const confirmed = await confirmDialog({
            title: `Replace ${file.fileName} in the project folder?`,
            description: `A ${file.fileName} already exists at ${result.path}. It will be overwritten with the copy saved for ${environment.name}.`,
            confirmLabel: 'Replace',
            variant: 'destructive',
          });
          if (!confirmed) return;
          result = await window.runova.environments.writeToFolder(environment.id, file.id, true);
        }
        toast.success(`Wrote ${file.fileName} to the project folder.`);
        if (result.notIgnored) {
          toast.warning(
            `${file.fileName} is not in .gitignore, so it could be committed. Add it before your next commit.`,
          );
        }
      }, 'Could not write that file.'),
    );
  }

  const toolbar = (
    <div className="flex flex-wrap items-center gap-2">
      <ServersVaultControls
        onRequestDialog={(mode) => {
          setUnlockMode(mode);
          setUnlockOpen(true);
        }}
      />
      <Button size="sm" variant="outline" onClick={() => void withVault(() => setImportOpen(true))}>
        <Download className="h-3.5 w-3.5" /> Import from folder
      </Button>
      <AddEnvironmentMenu
        onPick={(kind) => void withVault(() => setEnvironmentDialog({ open: true, kind }))}
      />
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <p className="max-w-xl text-sm text-muted-foreground">
          Keep this project's env files and logins for each stage in one place. Everything is stored
          encrypted on this computer, and can go into a password protected backup.
        </p>
        {environments.length > 0 && toolbar}
      </div>

      {environmentsQuery.isLoading && (
        <div className="flex flex-col gap-4 lg:flex-row">
          <Skeleton className="h-40 w-full lg:w-56" />
          <div className="flex flex-1 flex-col gap-4">
            <Skeleton className="h-36 w-full" />
            <Skeleton className="h-36 w-full" />
          </div>
        </div>
      )}

      {environmentsQuery.isError && (
        <p className="text-sm text-destructive">
          {ipcErrorMessage(environmentsQuery.error, 'Could not load environments.')}
        </p>
      )}

      {environmentsQuery.isSuccess && environments.length === 0 && (
        <SectionEmptyState
          icon={Key}
          title="No environments yet"
          description="Add production, staging or test, then save their .env files and credentials. Or pull in the .env files already in the project folder."
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => void withVault(() => setImportOpen(true))}
              >
                <Download className="h-3.5 w-3.5" /> Import from folder
              </Button>
              <AddEnvironmentMenu
                onPick={(kind) => void withVault(() => setEnvironmentDialog({ open: true, kind }))}
              />
            </div>
          }
        />
      )}

      {selected && (
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
          <nav className="flex gap-1 overflow-x-auto lg:w-56 lg:shrink-0 lg:flex-col">
            {environments.map((environment) => (
              <button
                key={environment.id}
                type="button"
                onClick={() => setSelectedId(environment.id)}
                className={cn(
                  'flex min-w-40 cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-left text-sm transition-colors',
                  environment.id === selected.id
                    ? 'bg-primary/15 text-foreground'
                    : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                <EnvironmentKindDot kind={environment.kind} />
                <span className="min-w-0 flex-1 truncate font-medium">{environment.name}</span>
                <span className="text-xs text-muted-foreground">
                  {environment.files.length + environment.credentials.length}
                </span>
              </button>
            ))}
          </nav>

          <div className="flex min-w-0 flex-1 flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-semibold">{selected.name}</h3>
              <EnvironmentKindBadge kind={selected.kind} />
              <div className="ml-auto flex items-center">
                <IconAction
                  label="Rename or change the kind"
                  onClick={() => setEnvironmentDialog({ open: true, initial: selected })}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </IconAction>
                <IconAction
                  label="Delete this environment"
                  onClick={() => void removeEnvironment(selected)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </IconAction>
              </div>
            </div>

            <Card className="glass">
              <CardHeader className="flex-row items-center justify-between gap-3 space-y-0">
                <div>
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <FileText className="h-4 w-4 text-primary" /> Env files
                  </CardTitle>
                  <CardDescription>
                    Saved copies you can write back to the folder, or link to a project file so they
                    follow its changes.
                  </CardDescription>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void withVault(() => setFileDialog({ open: true }))}
                >
                  <Plus className="h-3.5 w-3.5" /> Add file
                </Button>
              </CardHeader>
              <CardContent>
                {selected.files.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No env files saved yet.</p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {selected.files.map((file) => (
                      <li
                        key={file.id}
                        className={cn(
                          'flex items-center gap-3 rounded-md border px-3 py-2',
                          // Lights up at once, then fades back slowly.
                          liveUpdated.has(file.id)
                            ? 'bg-primary/15 ring-1 ring-primary/60'
                            : 'border-border bg-secondary/30 transition-colors duration-1000 motion-reduce:transition-none',
                        )}
                      >
                        <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-mono text-sm">{file.fileName}</p>
                          <p className="truncate text-xs text-muted-foreground">
                            {fileDetails(file)}
                          </p>
                          {file.link && (
                            <EnvFileLinkStatus
                              link={file.link}
                              absolutePath={linkedFilePath(project.folderPath, file.link.path)}
                              onUnlock={() => {
                                setUnlockMode('unlock');
                                setUnlockOpen(true);
                              }}
                              onConfirm={() =>
                                void withVault(() => setLinkDialog({ open: true, fileId: file.id }))
                              }
                            />
                          )}
                        </div>
                        <IconAction
                          label="Edit"
                          onClick={() => void withVault(() => setFileDialog({ open: true, file }))}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </IconAction>
                        <IconAction
                          label="History"
                          onClick={() =>
                            void withVault(() => setHistoryDialog({ open: true, fileId: file.id }))
                          }
                        >
                          <History className="h-3.5 w-3.5" />
                        </IconAction>
                        <IconAction label="Copy contents" onClick={() => copyFile(selected, file)}>
                          <Copy className="h-3.5 w-3.5" />
                        </IconAction>
                        {file.link ? (
                          <>
                            <LinkedFileMenu
                              onOpen={() => viewLinkedFile(file.link?.path ?? '')}
                              onReveal={() => openLinkedFile(file.link?.path ?? '', 'reveal')}
                              onOpenInEditor={() => openLinkedFile(file.link?.path ?? '', 'editor')}
                              onRelink={() =>
                                void withVault(() => setLinkDialog({ open: true, fileId: file.id }))
                              }
                              onUnlink={() => unlinkFile(selected, file)}
                            />
                            {/* Holds the folder write's place, so every row's buttons line up. */}
                            <span aria-hidden className="h-9 w-9 shrink-0" />
                          </>
                        ) : (
                          <>
                            <IconAction
                              label="Link to a project file"
                              onClick={() =>
                                void withVault(() => setLinkDialog({ open: true, fileId: file.id }))
                              }
                            >
                              <Link className="h-3.5 w-3.5" />
                            </IconAction>
                            <IconAction
                              label={`Write ${file.fileName} to the project folder`}
                              onClick={() => writeToFolder(selected, file)}
                            >
                              <Upload className="h-3.5 w-3.5" />
                            </IconAction>
                          </>
                        )}
                        <IconAction label="Delete" onClick={() => void removeFile(selected, file)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </IconAction>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            <Card className="glass">
              <CardHeader className="flex-row items-center justify-between gap-3 space-y-0">
                <div>
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <Key className="h-4 w-4 text-primary" /> Credentials
                  </CardTitle>
                  <CardDescription>
                    Databases, dashboards, servers and other logins for this stage.
                  </CardDescription>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void withVault(() => setCredentialDialog({ open: true }))}
                >
                  <Plus className="h-3.5 w-3.5" /> Add credential
                </Button>
              </CardHeader>
              <CardContent>
                {selected.credentials.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No credentials saved yet.</p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {selected.credentials.map((credential) => (
                      <li
                        key={credential.id}
                        className="flex items-center gap-3 rounded-md border border-border bg-secondary/30 px-3 py-2"
                      >
                        <Key className="h-4 w-4 shrink-0 text-muted-foreground" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{credential.label}</p>
                          <p className="truncate text-xs text-muted-foreground">
                            {[credential.username, credential.url].filter(Boolean).join(' · ') ||
                              updatedLabel(credential.updatedAt)}
                          </p>
                        </div>
                        {credential.url && /^https?:\/\//i.test(credential.url) && (
                          <IconAction
                            label="Open the URL"
                            onClick={() => void window.runova.shell.openExternal(credential.url)}
                          >
                            <Link className="h-3.5 w-3.5" />
                          </IconAction>
                        )}
                        <IconAction
                          label={credential.hasSecret ? 'Copy password' : 'No password saved'}
                          disabled={!credential.hasSecret}
                          onClick={() => copySecret(selected, credential)}
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </IconAction>
                        <IconAction
                          label="Edit"
                          onClick={() =>
                            void withVault(() => setCredentialDialog({ open: true, credential }))
                          }
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </IconAction>
                        <IconAction
                          label="Delete"
                          onClick={() => void removeCredential(selected, credential)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </IconAction>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      <EnvironmentFormDialog
        open={environmentDialog.open}
        onOpenChange={(open) => setEnvironmentDialog((current) => ({ ...current, open }))}
        projectId={project.id}
        initial={environmentDialog.initial}
        initialKind={environmentDialog.kind}
        onSaved={(environment) => {
          setSelectedId(environment.id);
          refresh();
        }}
      />
      {selected && (
        <>
          <EnvFileDialog
            open={fileDialog.open}
            onOpenChange={(open) => setFileDialog((current) => ({ ...current, open }))}
            environment={selected}
            file={fileDialog.file}
            onSaved={refresh}
          />
          {historyFile && (
            <EnvFileHistoryDialog
              open={historyDialog.open}
              onOpenChange={(open) => setHistoryDialog((current) => ({ ...current, open }))}
              environment={selected}
              file={historyFile}
              onRestored={refresh}
            />
          )}
          {linkFile && (
            <LinkEnvFileDialog
              open={linkDialog.open}
              onOpenChange={(open) => setLinkDialog((current) => ({ ...current, open }))}
              projectId={project.id}
              environment={selected}
              file={linkFile}
              onLinked={refresh}
            />
          )}
          <EnvCredentialDialog
            open={credentialDialog.open}
            onOpenChange={(open) => setCredentialDialog((current) => ({ ...current, open }))}
            environment={selected}
            initial={credentialDialog.credential}
            onSaved={refresh}
          />
        </>
      )}
      <ImportEnvFilesDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        projectId={project.id}
        environments={environments}
        onImported={refresh}
      />
      <SshVaultUnlockDialog
        open={unlockOpen}
        onOpenChange={(open) => {
          setUnlockOpen(open);
          if (!open) setAfterUnlock(null);
        }}
        mode={unlockMode}
        onUnlocked={handleUnlocked}
      />
    </div>
  );
}
