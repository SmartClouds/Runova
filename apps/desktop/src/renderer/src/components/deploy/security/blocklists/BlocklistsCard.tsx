import { coreErrorMessage } from '@shared/coreErrors';
import { checkApiKey, DROP_LABELS } from '@shared/deploy/blocklistValidation';
import { compactNumber } from '@shared/deploy/trafficFormat';
import type {
  BlocklistAddressCheck,
  BlocklistSourceInfo,
  BlocklistsInfo,
  BlocklistsResult,
} from '@shared/deployBlocklistsTypes';
import type { DeployServer } from '@shared/deployTypes';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Ban, ExternalLink, Key, RefreshCw, Search, Spinner } from '@/components/icons';
import { Chip, type ChipTone, Notice, SECTION_HEADING } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SecretInput } from '@/components/ui/secret-input';
import { Switch } from '@/components/ui/switch';
import { queryKeys } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { confirmDialog } from '@/stores/confirmStore';
import { useProofStepUp } from '../../overview/useProofStepUp';
import { ago } from '../format';
import {
  CARD_BODY,
  CARD_ROWS,
  SecurityCard as Card,
  LoadFailure,
  RowsSkeleton,
} from '../SecurityCard';
import { BLOCKLIST_TEXT, inUseText, leftOutText, STATE_LABEL } from './text';

const STATE_TONE: Record<BlocklistSourceInfo['state'], ChipTone> = {
  off: 'neutral',
  waiting: 'primary',
  ok: 'success',
  failing: 'warning',
};

function Link({ href, children }: { href: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <button
      type="button"
      className="inline-flex items-center gap-1 font-medium text-primary hover:text-primary/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
      onClick={() => void window.runova.shell.openExternal(href)}
    >
      {children}
      <ExternalLink className="h-2.5 w-2.5" />
    </button>
  );
}

/**
 * Shared blocklists (T039): the well-known lists of bad addresses the server can download and have
 * nginx refuse. Everyone sees the lists and checks an address. Only the Owner turns a list on, which
 * accepts the provider's terms (each row links them), with a step-up, and saves the AbuseIPDB key,
 * which never comes back. An Admin turns a list off and asks for an update.
 */
export function BlocklistsCard({
  server,
  owner,
  admin,
}: {
  server: DeployServer;
  owner: boolean;
  admin: boolean;
}): React.JSX.Element {
  const serverId = server.id;
  const queryClient = useQueryClient();
  const stepUp = useProofStepUp(server);
  const [busy, setBusy] = useState<string | null>(null);
  const lists = useQuery({
    queryKey: queryKeys.deployBlocklists(serverId),
    queryFn: () => window.runova.deployBlocklists.list(serverId),
    retry: false,
    refetchInterval: 60_000,
  });
  const info = lists.data;

  function refetch(): void {
    void queryClient.invalidateQueries({ queryKey: queryKeys.deployBlocklists(serverId) });
  }

  /** Shows what the core answered; true when it took the change. */
  function settle(result: BlocklistsResult | undefined, done: string): boolean {
    if (!result) return false;
    queryClient.setQueryData<BlocklistsInfo>(
      queryKeys.deployBlocklists(serverId),
      result.blocklists,
    );
    if (result.problems.length > 0) {
      toast.error(result.problems.join(' '));
      return false;
    }
    toast.success(done);
    return true;
  }

  async function act(id: string, work: () => Promise<boolean | undefined>): Promise<void> {
    setBusy(id);
    try {
      await work();
    } catch (error) {
      toast.error(coreErrorMessage(error));
    } finally {
      setBusy(null);
    }
  }

  async function turnOn(source: BlocklistSourceInfo): Promise<void> {
    if (source.needsKey && !source.hasKey) {
      toast.error(BLOCKLIST_TEXT.keyNeeded);
      return;
    }
    const accepted = await confirmDialog({
      title: BLOCKLIST_TEXT.enableTitle(source.name),
      description: BLOCKLIST_TEXT.enableBody(source),
      confirmLabel: BLOCKLIST_TEXT.enableConfirm,
      icon: Ban,
    });
    if (!accepted) return;
    await act(source.id, async () =>
      settle(
        await stepUp.run(
          (proof) =>
            window.runova.deployBlocklists.enable({ serverId, sourceId: source.id, ...proof }),
          BLOCKLIST_TEXT.enableStepUp(source.name),
        ),
        BLOCKLIST_TEXT.turnedOn(source.name),
      ),
    );
  }

  async function turnOff(source: BlocklistSourceInfo): Promise<void> {
    await act(source.id, async () =>
      settle(
        await window.runova.deployBlocklists.disable({ serverId, sourceId: source.id }),
        BLOCKLIST_TEXT.turnedOff(source.name),
      ),
    );
  }

  async function saveKey(source: BlocklistSourceInfo, key: string): Promise<boolean> {
    let saved = false;
    await act(`${source.id}:key`, async () => {
      saved = settle(
        await stepUp.run(
          (proof) =>
            window.runova.deployBlocklists.saveKey({
              serverId,
              sourceId: source.id,
              key,
              ...proof,
            }),
          key.trim()
            ? BLOCKLIST_TEXT.keyStepUp(source.name)
            : BLOCKLIST_TEXT.removeKeyStepUp(source.name),
        ),
        key.trim() ? BLOCKLIST_TEXT.keySaved : BLOCKLIST_TEXT.keyRemoved,
      );
      return saved;
    });
    return saved;
  }

  async function update(): Promise<void> {
    await act('refresh', async () =>
      settle(await window.runova.deployBlocklists.refresh(serverId), BLOCKLIST_TEXT.updated),
    );
  }

  const anyOn = info?.sources.some((source) => source.enabled) ?? false;

  return (
    <>
      <Card
        icon={<Ban />}
        title={BLOCKLIST_TEXT.title}
        description={BLOCKLIST_TEXT.description}
        tone="primary"
        extra={
          info && info.inUse > 0 ? (
            <Chip tone="primary">{compactNumber(info.inUse)} blocked</Chip>
          ) : undefined
        }
        actions={
          <>
            <Button
              size="sm"
              variant="soft"
              disabled={lists.isFetching}
              aria-label="Read again"
              onClick={refetch}
            >
              <RefreshCw className={cn(lists.isFetching && 'motion-safe:animate-spin')} />
            </Button>
            {admin && anyOn && (
              <Button
                size="sm"
                variant="soft"
                disabled={busy === 'refresh'}
                onClick={() => void update()}
              >
                {busy === 'refresh' ? (
                  <Spinner className="motion-safe:animate-spin" />
                ) : (
                  <RefreshCw />
                )}
                Update now
              </Button>
            )}
          </>
        }
      >
        {lists.isPending ? (
          <RowsSkeleton rows={3} />
        ) : lists.isError || !info ? (
          <LoadFailure message={coreErrorMessage(lists.error)} onRetry={refetch} />
        ) : (
          <>
            <div className={cn(CARD_BODY, 'space-y-2.5')}>
              {!info.nginxReadsLists && (
                <Notice size="sm" tone="warning">
                  {BLOCKLIST_TEXT.waitsForApply}
                </Notice>
              )}
              {info.nginxError && (
                <Notice size="sm" tone="destructive" role="alert">
                  {info.nginxError}
                </Notice>
              )}
              <p className="text-xs text-muted-foreground">
                {BLOCKLIST_TEXT.cloudflare}
                {!owner && !anyOn && ` ${BLOCKLIST_TEXT.ownerOnly}`}
              </p>
            </div>
            <ul className={CARD_ROWS} aria-label="Blocklists">
              {info.sources.map((source) => (
                <SourceRow
                  key={source.id}
                  source={source}
                  owner={owner}
                  admin={admin}
                  busy={busy}
                  onToggle={(on) => void (on ? turnOn(source) : turnOff(source))}
                  onSaveKey={(key) => saveKey(source, key)}
                />
              ))}
            </ul>
            <AddressCheck serverId={serverId} />
          </>
        )}
      </Card>
      {stepUp.dialog}
    </>
  );
}

function SourceRow({
  source,
  owner,
  admin,
  busy,
  onToggle,
  onSaveKey,
}: {
  source: BlocklistSourceInfo;
  owner: boolean;
  admin: boolean;
  busy: string | null;
  onToggle: (on: boolean) => void;
  onSaveKey: (key: string) => Promise<boolean>;
}): React.JSX.Element {
  // Turning on is the Owner's (it accepts the terms); turning off is any Admin's.
  const canToggle = source.enabled ? admin : owner;
  const left = leftOutText(source.leftOut);
  const switchId = `blocklist-${source.id}`;
  return (
    <li className="space-y-2 px-4 py-3.5">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={switchId} className="text-sm font-medium">
              {source.name}
            </label>
            <Chip tone={STATE_TONE[source.state]}>{STATE_LABEL[source.state]}</Chip>
            {source.enabled && (source.state === 'ok' || source.entries > 0) && (
              <span className="text-xs tabular-nums text-muted-foreground">
                {inUseText(source)}
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground">{source.description}</p>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
            <span>By {source.operator}</span>
            <Link href={source.terms}>Terms of use</Link>
            {source.homepage !== source.terms && <Link href={source.homepage}>About the list</Link>}
            {source.updatedAtUnixMs !== undefined && (
              <span>Updated {ago(source.updatedAtUnixMs)}</span>
            )}
            {source.enabledBy && <span>Turned on by {source.enabledBy}</span>}
          </p>
          {left && <p className="text-[11px] text-muted-foreground">{left}</p>}
          {source.error && (
            <Notice size="sm" tone="warning" role="alert">
              {source.error}
              {source.entries > 0 && ' The last good copy stays in use.'}
            </Notice>
          )}
        </div>
        {busy === source.id ? (
          <Spinner className="mt-1 h-4 w-4 text-muted-foreground motion-safe:animate-spin" />
        ) : (
          <Switch
            id={switchId}
            checked={source.enabled}
            disabled={!canToggle || busy !== null}
            aria-label={`${source.enabled ? 'Turn off' : 'Turn on'} ${source.name}`}
            onCheckedChange={onToggle}
          />
        )}
      </div>
      {source.needsKey && owner && (
        <KeyForm source={source} busy={busy === `${source.id}:key`} onSave={onSaveKey} />
      )}
      {source.needsKey && !owner && !source.hasKey && (
        <p className="text-[11px] text-muted-foreground">
          Needs an API key, which the Owner saves.
        </p>
      )}
    </li>
  );
}

function KeyForm({
  source,
  busy,
  onSave,
}: {
  source: BlocklistSourceInfo;
  busy: boolean;
  onSave: (key: string) => Promise<boolean>;
}): React.JSX.Element {
  const [editing, setEditing] = useState(false);
  const [key, setKey] = useState('');
  const problem = key.trim() ? checkApiKey(key) : null;
  const inputId = `blocklist-key-${source.id}`;

  async function save(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (!key.trim() || problem) return;
    if (await onSave(key)) {
      setKey('');
      setEditing(false);
    }
  }

  if (source.hasKey && !editing) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Chip tone="success">
          <Key /> Key saved
        </Chip>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEditing(true)}>
          Replace
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void onSave('')}>
          Remove
        </Button>
      </div>
    );
  }

  return (
    <form className="space-y-1.5" onSubmit={(event) => void save(event)}>
      <label htmlFor={inputId} className={SECTION_HEADING}>
        {source.name} API key
      </label>
      <div className="flex items-center gap-2">
        <SecretInput
          id={inputId}
          value={key}
          onChange={setKey}
          placeholder="Paste your API key"
          className="h-8 w-80 max-w-full text-xs"
          autoComplete="off"
          spellCheck={false}
        />
        <Button size="sm" type="submit" disabled={busy || !key.trim() || problem !== null}>
          {busy ? <Spinner className="motion-safe:animate-spin" /> : <Key />}
          Save key
        </Button>
        {editing && (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEditing(false)}>
            Cancel
          </Button>
        )}
      </div>
      {problem && <p className="text-[11px] text-destructive">{problem}</p>}
      <p className="text-[11px] text-muted-foreground">
        The key goes to the server, sealed there, and is never shown again.
      </p>
    </form>
  );
}

function AddressCheck({ serverId }: { serverId: string }): React.JSX.Element {
  const [address, setAddress] = useState('');
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<BlocklistAddressCheck | null>(null);

  async function check(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (!address.trim()) return;
    setChecking(true);
    try {
      setResult(await window.runova.deployBlocklists.check({ serverId, address: address.trim() }));
    } catch (error) {
      toast.error(coreErrorMessage(error));
    } finally {
      setChecking(false);
    }
  }

  return (
    <form className={cn(CARD_BODY, 'space-y-2')} onSubmit={(event) => void check(event)}>
      <label htmlFor={`blocklist-check-${serverId}`} className={SECTION_HEADING}>
        {BLOCKLIST_TEXT.checkTitle}
      </label>
      <p className="text-xs text-muted-foreground">{BLOCKLIST_TEXT.checkHint}</p>
      <div className="flex items-center gap-2">
        <Input
          id={`blocklist-check-${serverId}`}
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          placeholder="203.0.113.7 or 2001:db8::1"
          className="h-8 max-w-xs font-mono text-xs"
          maxLength={100}
          spellCheck={false}
        />
        <Button size="sm" variant="soft" type="submit" disabled={checking || !address.trim()}>
          {checking ? <Spinner className="motion-safe:animate-spin" /> : <Search />}
          Check
        </Button>
      </div>
      {result && (
        <div aria-live="polite" className="text-xs">
          {result.problems.length > 0 ? (
            <p className="text-destructive">{result.problems.join(' ')}</p>
          ) : result.matches.length === 0 ? (
            <p className="text-muted-foreground">
              {BLOCKLIST_TEXT.notListed(result.address ?? address)}
            </p>
          ) : (
            <ul className="space-y-1" aria-label="Lists holding the address">
              {result.matches.map((match) => (
                <li
                  key={`${match.sourceId}:${match.network}`}
                  className="flex flex-wrap items-center gap-2"
                >
                  <span className="font-medium">{match.sourceName}</span>
                  <span className="font-mono text-muted-foreground">{match.network}</span>
                  {match.inUse ? (
                    <Chip tone="destructive">
                      <Ban /> Refused by nginx
                    </Chip>
                  ) : (
                    <Chip tone="neutral">
                      Not refused
                      {match.leftOutBecause && `: ${DROP_LABELS[match.leftOutBecause]}`}
                    </Chip>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </form>
  );
}
