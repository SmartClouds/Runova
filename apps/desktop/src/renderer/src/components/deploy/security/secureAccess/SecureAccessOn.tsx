import type { DeployServer } from '@shared/deployTypes';
import type {
  SecureAccessChoice,
  SecureAccessNow,
  SecureAccessPlan,
  SecureAccessRun,
} from '@shared/secureAccessTypes';
import { useState } from 'react';
import { GuidedFix } from '@/components/cloudflare/server/GuidedFix';
import { Lock, Power, RefreshCw } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { Notice } from '../../deployKit';
import { Risks } from './SecureAccessForm';
import { WaysIn } from './WaysIn';

/** The choices that finish what is on already, or null when this computer cannot make them. */
function finishing(
  plan: SecureAccessPlan,
  now: SecureAccessNow,
  acceptRisks: boolean,
): SecureAccessChoice | null {
  const zone = plan.zones.find(({ name }) => now.domain.endsWith(`.${name}`));
  return zone
    ? {
        zoneId: zone.id,
        label: now.domain.slice(0, -(zone.name.length + 1)),
        ssh: plan.canCloseSsh ? plan.sshWay : 'open',
        acceptRisks,
      }
    : null;
}

/** How it stands: which ways in are open, and the one thing left to do when there is one. */
export function SecureAccessOn({
  server,
  plan,
  now,
  last,
  owner,
  busy,
  problem,
  onCheck,
  onFinish,
  onTurnOff,
}: {
  server: DeployServer;
  plan: SecureAccessPlan;
  now: SecureAccessNow;
  /** The run that ended here, for what it left open and why. */
  last: SecureAccessRun | null;
  owner: boolean;
  busy: 'start' | 'check' | 'off' | null;
  problem: unknown;
  onCheck: () => void;
  onFinish: (choice: SecureAccessChoice) => void;
  onTurnOff: () => void;
}): React.JSX.Element {
  const [acceptRisks, setAcceptRisks] = useState(false);
  const works = now.connected && now.check?.ok !== false;
  const notes = (last?.kind === 'on' ? last.steps : []).flatMap(({ id, note }) =>
    note ? [{ id, note }] : [],
  );
  const finish = finishing(plan, now, acceptRisks);
  const sshLeft = now.portsClosed && now.ssh === 'open' && !now.sshReopened;
  const canFinish = finish !== null && (!now.portsClosed || (sshLeft && plan.canCloseSsh));

  return (
    <div className="space-y-4">
      <WaysIn
        domain={now.domain}
        host={server.host}
        works={works}
        terminals={now.ssh === 'cloudflare'}
        doors={[
          { port: 80, open: !now.portsClosed },
          { port: 443, open: !now.portsClosed },
          { port: server.port, ssh: true, open: now.ssh === 'open' || now.sshReopened },
        ]}
      />
      {now.check?.ok === false && now.check.message && (
        <Notice tone="destructive" role="alert">
          {now.check.message}
        </Notice>
      )}
      {now.warnings.map((warning) => (
        <Notice key={warning} tone="warning" size="sm">
          {warning}
        </Notice>
      ))}
      {notes.map(({ id, note }) => (
        <Notice key={id} size="sm">
          {note}
        </Notice>
      ))}
      {now.ssh !== 'open' && (
        <p className="text-xs text-muted-foreground">
          {now.reopensSsh
            ? 'If the name stops answering, the server opens SSH again by itself so you can still get in, and closes it once the name is back.'
            : 'SSH does not open by itself if the name stops answering. Turn that on under Firewall, Cloudflare Tunnel.'}
        </p>
      )}
      {owner && !now.portsClosed && plan.risks.length > 0 && (
        <Risks
          risks={plan.risks}
          accepted={acceptRisks}
          disabled={busy !== null}
          onAccept={setAcceptRisks}
        />
      )}
      {problem ? <GuidedFix error={problem} /> : null}
      <div className="flex flex-wrap gap-2">
        {owner && canFinish && finish && (
          <Button
            size="sm"
            disabled={busy !== null || (!now.portsClosed && plan.risks.length > 0 && !acceptRisks)}
            onClick={() => onFinish(finish)}
          >
            <Lock className="h-3.5 w-3.5" /> {now.portsClosed ? 'Close SSH too' : 'Close the ports'}
          </Button>
        )}
        <Button size="sm" variant="soft" disabled={busy !== null} onClick={onCheck}>
          <RefreshCw
            className={cn('h-3.5 w-3.5', busy === 'check' && 'motion-safe:animate-spin')}
          />{' '}
          Check now
        </Button>
        {owner && (
          <Button size="sm" variant="danger" disabled={busy !== null} onClick={onTurnOff}>
            <Power className="h-3.5 w-3.5" /> Turn off
          </Button>
        )}
      </div>
      {!owner && (
        <p className="text-xs text-muted-foreground">Only an Owner can change secure access.</p>
      )}
    </div>
  );
}
