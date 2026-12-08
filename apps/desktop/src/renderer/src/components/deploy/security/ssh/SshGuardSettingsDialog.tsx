import { coreErrorMessage } from '@shared/coreErrors';
import { ladderInBrief, sshLadderNote, stepsOf } from '@shared/deploy/blockLadder';
import type { SshGuardSettings } from '@shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import { SSH_GUARD_LIMITS } from '@shared/deploy/sshGuardValidation';
import type { DeployServer } from '@shared/deployTypes';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Spinner } from '@/components/icons';
import { Notice } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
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
import { Switch } from '@/components/ui/switch';
import { queryKeys } from '@/lib/queryKeys';
import { useProofStepUp } from '../../overview/useProofStepUp';
import { useTrafficStatus } from '../../traffic/hooks';

function NumberField({
  id,
  label,
  value,
  onChange,
  disabled,
  hint,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  hint: string;
}): React.JSX.Element {
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <Input
        id={id}
        inputMode="numeric"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value.replace(/[^\d]/g, ''))}
        className="h-8"
      />
      <p className="text-[11px] text-muted-foreground">{hint}</p>
    </div>
  );
}

function Toggle({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}): React.JSX.Element {
  return (
    <label className="flex items-start justify-between gap-4">
      <span>
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
      <Switch aria-label={label} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </label>
  );
}

/**
 * Auto-block takes its lengths from the one ladder in Traffic settings (T034, D013), so this says
 * what that ladder is. A core without traffic settings still gets the pointer, without the steps.
 */
function LadderLine({ serverId }: { serverId: string }): React.JSX.Element {
  const traffic = useTrafficStatus(serverId);
  const steps = traffic.data ? stepsOf(traffic.data.autoBlock) : null;
  const note = steps ? sshLadderNote(steps) : null;
  return (
    <div className="space-y-0.5 text-xs text-muted-foreground">
      <p>
        {steps
          ? `Each automatic block follows the ladder in Traffic settings: ${ladderInBrief(steps)}.`
          : 'Each automatic block follows the ladder in Traffic settings.'}
      </p>
      {note && <p>{note}</p>}
    </div>
  );
}

/**
 * How the SSH guard watches a server (T031): on or off, how many wrong passwords in how long flag
 * an address, and how long a block lasts. Admins change those. Auto-block lets the server block a
 * flagged address by itself, so only an Owner turns it on or off, after confirming their password.
 * Everyone else reads the settings.
 */
export function SshGuardSettingsDialog({
  server,
  settings,
  admin,
  owner,
  onClose,
}: {
  server: DeployServer;
  settings: SshGuardSettings;
  admin: boolean;
  owner: boolean;
  onClose: () => void;
}): React.JSX.Element {
  const serverId = server.id;
  const queryClient = useQueryClient();
  const stepUp = useProofStepUp(server);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [form, setForm] = useState(() => ({
    enabled: settings.enabled,
    attempts: String(settings.attempts),
    windowMinutes: String(settings.windowMinutes),
    blockMinutes: String(settings.blockMinutes),
    autoBlock: settings.autoBlock,
  }));
  const { attempts, windowMinutes, blockMinutes } = SSH_GUARD_LIMITS;
  const settingsChanged =
    form.enabled !== settings.enabled ||
    Number(form.attempts) !== settings.attempts ||
    Number(form.windowMinutes) !== settings.windowMinutes ||
    Number(form.blockMinutes) !== settings.blockMinutes;
  const autoBlockChanged = form.autoBlock !== settings.autoBlock;

  async function save(): Promise<void> {
    setBusy(true);
    setProblems([]);
    try {
      if (admin && settingsChanged) {
        const result = await window.runova.deploySshGuard.saveSettings({
          serverId,
          settings: {
            enabled: form.enabled,
            attempts: Number(form.attempts),
            windowMinutes: Number(form.windowMinutes),
            blockMinutes: Number(form.blockMinutes),
          },
        });
        if (result.problems.length > 0) {
          setProblems(result.problems);
          return;
        }
      }
      if (owner && autoBlockChanged) {
        const result = await stepUp.run(
          (proof) =>
            window.runova.deploySshGuard.saveAutoBlock({
              serverId,
              autoBlock: form.autoBlock,
              ...proof,
            }),
          'change auto-block',
        );
        if (!result) return;
        if (result.problems.length > 0) {
          setProblems(result.problems);
          return;
        }
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.deploySshGuard(serverId) });
      toast.success('SSH sign-in settings saved.');
      onClose();
    } catch (error) {
      setProblems([coreErrorMessage(error)]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>SSH sign-in settings</DialogTitle>
            <DialogDescription>
              {admin
                ? `How ${server.nickname} watches for SSH password guessing, and how long a block lasts.`
                : `How ${server.nickname} watches for SSH password guessing. An Admin or Owner can change it.`}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <Toggle
              label="Watch for password guessing"
              hint="Counts the wrong passwords in sshd's log, and raises an alert while someone keeps guessing and sshd accepts passwords."
              checked={form.enabled}
              disabled={!admin}
              onChange={(enabled) => setForm((f) => ({ ...f, enabled }))}
            />
            <div className="grid grid-cols-2 gap-3">
              <NumberField
                id="ssh-guard-attempts"
                label="Flag an address after (wrong passwords)"
                value={form.attempts}
                disabled={!admin}
                hint={`${attempts[0]} to ${attempts[1]}.`}
                onChange={(value) => setForm((f) => ({ ...f, attempts: value }))}
              />
              <NumberField
                id="ssh-guard-window"
                label="Within (minutes)"
                value={form.windowMinutes}
                disabled={!admin}
                hint={`${windowMinutes[0]} to ${windowMinutes[1]}.`}
                onChange={(value) => setForm((f) => ({ ...f, windowMinutes: value }))}
              />
            </div>
            <NumberField
              id="ssh-guard-block"
              label="Block by hand for (minutes)"
              value={form.blockMinutes}
              disabled={!admin}
              hint={`How long a block you make by hand lasts: ${blockMinutes[0]} to ${blockMinutes[1]} (30 days). Every block ends by itself.`}
              onChange={(value) => setForm((f) => ({ ...f, blockMinutes: value }))}
            />
            <div className="space-y-2 border-t border-foreground/[0.08] pt-4">
              <Toggle
                label="Block guessers by itself"
                hint="The firewall blocks a flagged address from SSH. Never this computer's address, your allowlist, private addresses, or one that signed in during the last day."
                checked={form.autoBlock}
                disabled={!owner}
                onChange={(autoBlock) => setForm((f) => ({ ...f, autoBlock }))}
              />
              <LadderLine serverId={serverId} />
              {!owner && (
                <Notice size="sm">
                  Only an Owner can change auto-block, after confirming their password.
                </Notice>
              )}
            </div>
            {problems.length > 0 && (
              <Notice size="sm" tone="destructive" role="alert">
                <ul className="space-y-0.5">
                  {problems.map((problem) => (
                    <li key={problem}>{problem}</li>
                  ))}
                </ul>
              </Notice>
            )}
          </div>
          <DialogFooter>
            <Button variant="soft" disabled={busy} onClick={onClose}>
              {admin || owner ? 'Cancel' : 'Close'}
            </Button>
            {(admin || owner) && (
              <Button
                disabled={busy || (!settingsChanged && !autoBlockChanged)}
                onClick={() => void save()}
              >
                {busy && <Spinner className="motion-safe:animate-spin" />}
                Save
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {stepUp.dialog}
    </>
  );
}
