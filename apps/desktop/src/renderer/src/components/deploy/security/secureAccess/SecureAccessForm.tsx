import type { DeployServer } from '@shared/deployTypes';
import type {
  SecureAccessChoice,
  SecureAccessPlan,
  SecureAccessRisk,
} from '@shared/secureAccessTypes';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';
import { GuidedFix } from '@/components/cloudflare/server/GuidedFix';
import { CircleCheck, Shield, Spinner, TriangleAlert } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Combobox } from '@/components/ui/combobox';
import { FIELD_SURFACE } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { queryKeys } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { Notice } from '../../deployKit';
import { WaysIn } from './WaysIn';

/** How long typing rests before the name is looked up. */
const TYPING_MS = 350;

const RISK: Record<SecureAccessRisk['kind'], string> = {
  'not-on-cloudflare': 'is not in this Cloudflare account',
  mail: 'receives mail, which cannot go through Cloudflare',
  'deep-name': "has more dots than Cloudflare's free certificate covers",
  'other-server': "answers there itself, outside Runova's websites",
};

function useRested(value: string): string {
  const [rested, setRested] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setRested(value), TYPING_MS);
    return () => clearTimeout(timer);
  }, [value]);
  return rested;
}

/** The sites that need the open ports, and the tick that closes them all the same. */
export function Risks({
  risks,
  accepted,
  disabled,
  onAccept,
}: {
  risks: SecureAccessRisk[];
  accepted: boolean;
  disabled: boolean;
  onAccept: (accepted: boolean) => void;
}): React.JSX.Element {
  const id = useId();
  return (
    <Notice tone="warning">
      <div className="space-y-2">
        <p>
          {risks.length === 1 ? 'This needs' : 'These need'} ports 80 and 443 open, so they stay
          open, and SSH with them. The new name works all the same.
        </p>
        <ul
          aria-label="What needs the open ports"
          className="max-h-40 space-y-1 overflow-y-auto text-xs"
        >
          {risks.map((risk) => (
            <li key={`${risk.kind} ${risk.name}`} className="text-muted-foreground">
              <span className="break-all font-medium text-foreground">{risk.name}</span>{' '}
              {RISK[risk.kind]}
            </li>
          ))}
        </ul>
        <div className="flex items-center gap-2">
          <Checkbox
            id={id}
            checked={accepted}
            disabled={disabled}
            onCheckedChange={(checked) => onAccept(checked === true)}
          />
          <Label htmlFor={id} className="text-xs font-normal">
            Close the ports anyway. I know {risks.length === 1 ? 'it stops' : 'they stop'}{' '}
            answering.
          </Label>
        </div>
      </div>
    </Notice>
  );
}

/**
 * Everything there is to choose: a name, which is filled in already, and whether SSH closes too.
 * What it comes to is drawn under them before the button is pressed.
 */
export function SecureAccessForm({
  server,
  plan,
  busy,
  problem,
  onStart,
  onRetry,
  checking,
}: {
  server: DeployServer;
  plan: SecureAccessPlan;
  busy: boolean;
  /** Why the start itself failed. */
  problem: unknown;
  onStart: (choice: SecureAccessChoice) => void;
  /** Reads the plan again, once something was put right at Cloudflare. */
  onRetry: () => void;
  checking: boolean;
}): React.JSX.Element {
  const id = useId();
  const [typed, setTyped] = useState<string | null>(null);
  const [zoneId, setZoneId] = useState(plan.zones[0]?.id ?? '');
  const [closeSsh, setCloseSsh] = useState(true);
  const [acceptRisks, setAcceptRisks] = useState(false);
  const label = (typed ?? plan.suggestedLabel).trim().toLowerCase();
  const zone = plan.zones.find((candidate) => candidate.id === zoneId) ?? plan.zones[0];
  const domain = `${label || '…'}.${zone?.name ?? ''}`;
  const rested = useRested(label);
  const name = useQuery({
    queryKey: queryKeys.secureAccessName(server.id, zone?.id ?? '', rested),
    queryFn: () =>
      window.runova.secureAccess.checkName({
        serverId: server.id,
        zoneId: zone?.id ?? '',
        label: rested,
      }),
    enabled: zone !== undefined && rested !== '',
    retry: false,
  });
  const settled = rested === label && name.data ? name.data : null;
  const wrong = settled && (settled.state === 'taken' || settled.state === 'invalid');

  const portsClose = plan.risks.length === 0 || acceptRisks;
  const ssh = closeSsh && plan.canCloseSsh ? plan.sshWay : 'open';
  const sshCloses = portsClose && ssh !== 'open';

  function submit(event: React.FormEvent): void {
    event.preventDefault();
    if (zone) onStart({ zoneId: zone.id, label, ssh, acceptRisks });
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {plan.problem !== null && (
        <GuidedFix error={new Error(plan.problem)} onRetry={onRetry} retrying={checking} />
      )}
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-name`}>Name for this server</Label>
        <div
          className={cn(
            FIELD_SURFACE,
            'flex h-10 max-w-xl items-center rounded-full pl-4 pr-1 text-sm',
          )}
        >
          <input
            id={`${id}-name`}
            value={typed ?? plan.suggestedLabel}
            onChange={(event) => setTyped(event.target.value)}
            disabled={busy}
            spellCheck={false}
            autoComplete="off"
            aria-invalid={wrong ? true : undefined}
            aria-describedby={`${id}-name-state`}
            className="min-w-0 flex-1 bg-transparent font-medium text-foreground outline-none"
          />
          <span aria-hidden="true" className="px-1 text-muted-foreground">
            .
          </span>
          <Combobox
            ariaLabel="Domain"
            variant="bare"
            searchable={plan.zones.length > 6}
            className="h-8 w-auto min-w-36 max-w-[60%] shrink-0 rounded-full bg-foreground/[0.05] pl-3 pr-2"
            options={plan.zones.map(({ id: value, name: text }) => ({ value, label: text }))}
            value={zone?.id ?? ''}
            disabled={busy}
            onChange={setZoneId}
          />
        </div>
        <NameState id={`${id}-name-state`} domain={domain} state={settled} error={name.error} />
      </div>

      <div className="flex max-w-xl items-start justify-between gap-4">
        <div className="min-w-0">
          <label htmlFor={`${id}-ssh`} className="text-sm font-medium text-foreground">
            Close SSH as well
          </label>
          <p id={`${id}-ssh-hint`} className="text-xs leading-relaxed text-muted-foreground">
            {sshWords(plan)}
          </p>
        </div>
        <Switch
          id={`${id}-ssh`}
          checked={closeSsh && plan.canCloseSsh}
          disabled={busy || !plan.canCloseSsh}
          aria-describedby={`${id}-ssh-hint`}
          onCheckedChange={setCloseSsh}
        />
      </div>

      {plan.risks.length > 0 && (
        <Risks
          risks={plan.risks}
          accepted={acceptRisks}
          disabled={busy}
          onAccept={setAcceptRisks}
        />
      )}

      <div className="space-y-1.5">
        <p className="text-xs font-medium text-muted-foreground">Once it is on</p>
        <WaysIn
          domain={domain}
          host={server.host}
          terminals={sshCloses && ssh === 'cloudflare'}
          doors={[
            { port: 80, open: !portsClose },
            { port: 443, open: !portsClose },
            { port: server.port, ssh: true, open: !sshCloses },
          ]}
        />
        {portsClose && (
          <p className="text-xs text-muted-foreground">
            Your websites in Runova go through Cloudflare too. Websites you set up outside Runova
            stop answering when the ports close.
          </p>
        )}
      </div>

      {problem ? <GuidedFix error={problem} /> : null}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button
          type="submit"
          disabled={busy || !zone || label === '' || Boolean(wrong) || plan.problem !== null}
        >
          {busy ? (
            <Spinner className="h-3.5 w-3.5 motion-safe:animate-spin" />
          ) : (
            <Shield className="h-3.5 w-3.5" />
          )}
          Turn on secure access
        </Button>
        <p className="min-w-0 flex-1 basis-64 text-xs text-muted-foreground">
          No port closes until this computer has got in through the new name. If a step fails, the
          ports stay as they are.
        </p>
      </div>
    </form>
  );
}

function sshWords(plan: SecureAccessPlan): string {
  if (!plan.canCloseSsh) {
    return 'Update the server core first. This version cannot open SSH again by itself, so SSH stays open for now.';
  }
  const back = 'If the name ever stops answering, the server opens SSH again after 15 minutes.';
  return plan.sshWay === 'cloudflare'
    ? `Terminals and files in Runova keep working, through Cloudflare. Other SSH programs stop getting in. ${back}`
    : `Terminals and files stop working until you open SSH again, because the Cloudflare token has no Access permission. ${back}`;
}

function NameState({
  id,
  domain,
  state,
  error,
}: {
  id: string;
  domain: string;
  state: { state: string; message: string | null } | null;
  error: unknown;
}): React.JSX.Element {
  const bad = state?.state === 'taken' || state?.state === 'invalid';
  return (
    <p
      id={id}
      aria-live="polite"
      className={cn(
        'flex min-h-4 items-start gap-1.5 text-xs',
        bad ? 'text-destructive' : 'text-muted-foreground',
      )}
    >
      {bad ? (
        <>
          <TriangleAlert className="mt-px h-3 w-3 shrink-0" /> {state?.message}
        </>
      ) : state ? (
        <>
          <CircleCheck className="mt-px h-3 w-3 shrink-0 text-success" />
          <span>
            {state.state === 'own'
              ? `${domain} is this server's name already. Runova points it at the tunnel.`
              : `${domain} is free. Runova adds its DNS record for you.`}
          </span>
        </>
      ) : error ? (
        'The name could not be looked up now. It is checked again before anything changes.'
      ) : (
        'Looking the name up…'
      )}
    </p>
  );
}
