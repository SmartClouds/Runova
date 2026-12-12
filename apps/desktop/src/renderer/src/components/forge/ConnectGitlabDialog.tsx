import { GITLAB_COM, serverHost } from '@runova/core';
import {
  GITLAB_TOKEN_SCOPES,
  type GitlabTokenCheck,
  isInsecureServer,
  tokenPageUrl,
} from '@shared/gitlabTypes';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import {
  CircleCheck,
  CircleQuestion,
  CircleX,
  Copy,
  ExternalLink,
  Gitlab,
  Server,
  Spinner,
} from '@/components/icons';
import { Notice } from '@/components/pageKit';
import { ipcErrorMessage } from '@/components/projects/environments/ipcError';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SecretInput } from '@/components/ui/secret-input';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { HostCards } from './HostCards';

type Choice = 'com' | 'own';

/** What each scope is for, in the order they matter. */
const SCOPES: Record<(typeof GITLAB_TOKEN_SCOPES)[number], string> = {
  api: 'merge requests, issues, pipelines',
  write_repository: 'push and pull over HTTPS',
};

/** A typed address as the app will use it: `git.corp.example` means https. */
function addressOf(typed: string): string {
  const address = typed.trim().replace(/\/+$/, '');
  return address && !/^[a-z][a-z0-9+.-]*:\/\//i.test(address) ? `https://${address}` : address;
}

function ScopeList({ scopes }: { scopes: string[] | null }): React.JSX.Element {
  return (
    <ul aria-label="Token scopes" className="space-y-1">
      {GITLAB_TOKEN_SCOPES.map((scope) => {
        // The api scope covers git as well, so only api itself can be plainly missing.
        const held = scopes === null ? null : scopes.includes(scope) || scopes.includes('api');
        const Icon = held === null ? CircleQuestion : held ? CircleCheck : CircleX;
        const tone =
          held === null ? 'text-muted-foreground' : held ? 'text-success' : 'text-destructive';
        return (
          <li key={scope} className="flex items-center gap-2 text-xs">
            <Icon className={cn('h-3.5 w-3.5 shrink-0', tone)} />
            <span className="font-mono font-medium">{scope}</span>
            <span className={tone}>
              {held === null ? 'Not reported' : held ? 'Granted' : 'Missing'}
            </span>
            <span className="min-w-0 truncate text-muted-foreground">({SCOPES[scope]})</span>
          </li>
        );
      })}
    </ul>
  );
}

/** Who the token belongs to, so a wrong account is noticed before it is saved. */
function TokenOwner({ check }: { check: GitlabTokenCheck }): React.JSX.Element {
  const facts = [
    serverHost(check.baseUrl),
    check.version ? `GitLab ${check.version}` : null,
    check.expiresAt ? `token ends ${check.expiresAt}` : null,
  ].filter(Boolean);
  return (
    <section
      aria-label="Token check"
      className="space-y-3 rounded-2xl bg-foreground/[0.03] p-3.5 ring-1 ring-inset ring-foreground/[0.08] motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-top-1"
    >
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gitlab/15 text-sm font-semibold uppercase text-gitlab"
        >
          {(check.name ?? check.username).slice(0, 1)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex min-w-0 items-baseline gap-1.5 text-sm">
            <span className="truncate font-semibold">{check.name ?? check.username}</span>
            <span className="truncate text-xs text-muted-foreground">@{check.username}</span>
          </p>
          <p className="truncate text-[11px] text-muted-foreground">{facts.join(' · ')}</p>
        </div>
      </div>
      <ScopeList scopes={check.scopes} />
      {check.missingScopes.length > 0 ? (
        <Notice tone="destructive" size="sm">
          This token can not do what Runova needs. Create one with the{' '}
          <span className="font-mono">{check.missingScopes.join(', ')}</span> scope.
        </Notice>
      ) : check.connected ? (
        <Notice size="sm">
          {serverHost(check.baseUrl)} is connected already. Connecting replaces its saved token.
        </Notice>
      ) : null}
    </section>
  );
}

/**
 * Connects gitlab.com or the user's own GitLab server with a personal access token (E137). The
 * token is tried first, so what gets saved is known to work and to belong to the right account.
 * It is held in this dialog only until then.
 */
export function ConnectGitlabDialog({
  server,
  onClose,
}: {
  /** The address to start from. Left out, the dialog starts on gitlab.com. */
  server?: string;
  onClose: () => void;
}): React.JSX.Element {
  const serverId = useId();
  const tokenId = useId();
  const insecureId = useId();
  const [choice, setChoice] = useState<Choice>(!server || server === GITLAB_COM ? 'com' : 'own');
  const [typed, setTyped] = useState(server && server !== GITLAB_COM ? server : '');
  const [token, setToken] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [check, setCheck] = useState<GitlabTokenCheck | null>(null);
  const [busy, setBusy] = useState<'check' | 'save' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const address = choice === 'com' ? GITLAB_COM : addressOf(typed);
  const insecure = isInsecureServer(address);
  const ready = address !== '' && token.trim() !== '' && (!insecure || accepted);
  const usable = check !== null && check.missingScopes.length === 0;

  /** Anything typed makes the last answer about something else. */
  function change(apply: () => void): void {
    apply();
    setCheck(null);
    setProblem(null);
  }

  const input = () => ({
    server: address,
    token: token.trim(),
    ...(insecure ? { acceptInsecure: true } : {}),
  });

  async function runCheck(): Promise<void> {
    if (!ready || busy) return;
    setBusy('check');
    setProblem(null);
    setCheck(null);
    try {
      setCheck(await window.runova.gitlab.checkToken(input()));
    } catch (error) {
      setProblem(ipcErrorMessage(error, 'Could not check the token.'));
    } finally {
      setBusy(null);
    }
  }

  async function save(): Promise<void> {
    if (!usable || busy) return;
    setBusy('save');
    setProblem(null);
    try {
      const saved = await window.runova.gitlab.connect(input());
      toast.success(`Connected to ${serverHost(saved.baseUrl)}`, {
        description: `Signed in as @${saved.username}.`,
      });
      onClose();
    } catch (error) {
      setProblem(ipcErrorMessage(error, 'Could not save the connection.'));
    } finally {
      setBusy(null);
    }
  }

  async function copyScopes(): Promise<void> {
    await navigator.clipboard.writeText(GITLAB_TOKEN_SCOPES.join(', '));
    toast.success('Scopes copied');
  }

  return (
    <Dialog open onOpenChange={(next) => !next && busy !== 'save' && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gitlab/12 text-gitlab shadow-[0_0_36px_-12px_hsl(var(--gitlab)/0.8)]">
              <Gitlab className="h-5 w-5" />
            </span>
            <div className="min-w-0 space-y-1">
              <DialogTitle>Connect GitLab</DialogTitle>
              <DialogDescription>
                For merge requests, issues, pipelines and pushing over HTTPS.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <form
          className="-mx-1 min-h-0 space-y-4 overflow-y-auto px-1 py-1"
          onSubmit={(event) => {
            event.preventDefault();
            void (usable ? save() : runCheck());
          }}
        >
          <HostCards
            label="Where your GitLab is"
            value={choice}
            onChange={(value) => change(() => setChoice(value as Choice))}
            cards={[
              {
                value: 'com',
                icon: <Gitlab className="text-gitlab" />,
                title: 'GitLab.com',
                detail: 'The hosted service',
              },
              {
                value: 'own',
                icon: <Server className="text-muted-foreground" />,
                title: 'Your own server',
                detail: 'Self-managed',
              },
            ]}
          />

          {choice === 'own' ? (
            <div className="space-y-1.5">
              <Label htmlFor={serverId}>Server address</Label>
              <Input
                id={serverId}
                autoFocus={!typed}
                value={typed}
                onChange={(event) => change(() => setTyped(event.target.value))}
                placeholder="https://gitlab.example.com"
                spellCheck={false}
                autoComplete="off"
              />
              {insecure ? (
                <Notice tone="warning" size="sm" className="mt-2">
                  <label
                    htmlFor={insecureId}
                    className="flex cursor-pointer items-start gap-2 leading-snug"
                  >
                    <Checkbox
                      id={insecureId}
                      className="mt-px"
                      checked={accepted}
                      onCheckedChange={(value) => change(() => setAccepted(value === true))}
                    />
                    <span>
                      Send the token without encryption. Anyone on the network between this computer
                      and {serverHost(address)} could read it.
                    </span>
                  </label>
                </Notice>
              ) : null}
            </div>
          ) : null}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor={tokenId}>Access token</Label>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="text-primary"
                disabled={address === ''}
                onClick={() => void window.runova.shell.openExternal(tokenPageUrl(address))}
              >
                <ExternalLink />
                Create a token
              </Button>
            </div>
            <SecretInput
              id={tokenId}
              value={token}
              onChange={(value) => change(() => setToken(value))}
              placeholder="glpat-…"
            />
            <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] text-muted-foreground">
              Needs the scopes
              {GITLAB_TOKEN_SCOPES.map((scope) => (
                <span
                  key={scope}
                  className="rounded-md bg-foreground/[0.06] px-1.5 py-0.5 font-mono text-foreground/85"
                >
                  {scope}
                </span>
              ))}
              <SimpleTooltip label="Copy the scopes">
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label="Copy the scopes"
                  onClick={() => void copyScopes()}
                >
                  <Copy />
                </Button>
              </SimpleTooltip>
              It is kept encrypted on this computer.
            </p>
          </div>

          {problem ? (
            <Notice role="alert" tone="destructive" size="sm">
              {problem}
            </Notice>
          ) : null}
          {check ? <TokenOwner check={check} /> : null}
          {/* Enter in a field checks, then connects, without a second visible submit button. */}
          <button type="submit" hidden aria-hidden tabIndex={-1} />
        </form>

        <DialogFooter>
          <Button variant="ghost" disabled={busy === 'save'} onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={usable ? 'ghost' : 'default'}
            disabled={!ready || busy !== null}
            onClick={() => void runCheck()}
          >
            {busy === 'check' ? <Spinner className="animate-spin" /> : null}
            Check token
          </Button>
          <Button
            variant={usable ? 'default' : 'soft'}
            disabled={!usable || busy !== null}
            onClick={() => void save()}
          >
            {busy === 'save' ? <Spinner className="animate-spin" /> : null}
            Connect
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
