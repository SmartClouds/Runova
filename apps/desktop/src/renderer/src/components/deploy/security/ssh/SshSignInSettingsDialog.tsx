import { coreErrorMessage } from '@shared/coreErrors';
import type { SshSignInSettings } from '@shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import {
  checkSshSignInSettings,
  SSH_SIGN_IN_LIMITS,
  SSH_SIGN_IN_NOTIFY,
  trustedFromText,
  trustedToText,
} from '@shared/deploy/sshSignInValidation';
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
import { Radio } from '@/components/ui/radio';
import { Textarea } from '@/components/ui/textarea';
import { queryKeys } from '@/lib/queryKeys';
import { useProofStepUp } from '../../overview/useProofStepUp';

/**
 * Who hears about SSH sign-ins on a server (T033): every sign-in, only those from new places, or
 * nobody; the addresses and networks that stay quiet; and how many days sign-ins are kept. "Never"
 * or a wide trusted network silences the warning about a break-in, so only an Owner saves them,
 * after confirming their password. Everyone else reads.
 */
export function SshSignInSettingsDialog({
  server,
  settings,
  owner,
  onClose,
}: {
  server: DeployServer;
  settings: SshSignInSettings;
  owner: boolean;
  onClose: () => void;
}): React.JSX.Element {
  const serverId = server.id;
  const queryClient = useQueryClient();
  const stepUp = useProofStepUp(server);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [notify, setNotify] = useState(settings.notify);
  const [trusted, setTrusted] = useState(() => trustedToText(settings.trusted));
  const [keepDays, setKeepDays] = useState(String(settings.keepDays));
  const [minDays, maxDays] = SSH_SIGN_IN_LIMITS.keepDays;

  async function save(): Promise<void> {
    const request = { notify, trusted: trustedFromText(trusted), keepDays: Number(keepDays) };
    const found = checkSshSignInSettings(request);
    setProblems(found);
    if (found.length > 0) return;
    setBusy(true);
    try {
      const result = await stepUp.run(
        (proof) =>
          window.runova.deploySshGuard.saveSignInSettings({
            serverId,
            settings: request,
            ...proof,
          }),
        'change SSH sign-in notices',
      );
      if (!result) return;
      if (result.problems.length > 0) {
        setProblems(result.problems);
        return;
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.deploySshSignIns(serverId) });
      toast.success('SSH sign-in notices saved.');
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
            <DialogTitle>SSH sign-in notices</DialogTitle>
            <DialogDescription>
              When a sign-in on {server.nickname} raises an alert, which goes to this app and to
              Telegram when it is set up. Every sign-in is still listed.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <fieldset className="space-y-2" disabled={!owner || busy}>
              <legend className="mb-1 text-xs font-medium">Tell me about</legend>
              {SSH_SIGN_IN_NOTIFY.map((option) => (
                <label key={option.value} className="flex cursor-pointer items-start gap-2.5">
                  <Radio
                    name="ssh-sign-in-notify"
                    value={option.value}
                    checked={notify === option.value}
                    onChange={() => setNotify(option.value)}
                    className="mt-0.5"
                  />
                  <span>
                    <span className="block text-sm font-medium">{option.label}</span>
                    <span className="block text-xs text-muted-foreground">{option.hint}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            <div className="space-y-1">
              <Label htmlFor="ssh-sign-in-trusted" className="text-xs">
                Trusted addresses and networks
              </Label>
              <Textarea
                id="ssh-sign-in-trusted"
                value={trusted}
                rows={3}
                spellCheck={false}
                disabled={!owner || busy}
                placeholder="203.0.113.0/24"
                className="font-mono text-xs"
                onChange={(event) => setTrusted(event.target.value)}
              />
              <p className="text-[11px] text-muted-foreground">
                One a line, up to {SSH_SIGN_IN_LIMITS.maxTrusted}. Sign-ins from them never raise an
                alert, but are listed and still teach known places. This app's own connection is
                always quiet.
              </p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="ssh-sign-in-keep" className="text-xs">
                Keep sign-ins for (days)
              </Label>
              <Input
                id="ssh-sign-in-keep"
                inputMode="numeric"
                value={keepDays}
                disabled={!owner || busy}
                className="h-8 w-28"
                onChange={(event) => setKeepDays(event.target.value.replace(/[^\d]/g, ''))}
              />
              <p className="text-[11px] text-muted-foreground">
                {minDays} to {maxDays}. Known places are kept for a year after their last use, so
                older sign-ins going away does not make a place new again.
              </p>
            </div>
            {!owner && (
              <Notice size="sm">
                Only an Owner can change these, after confirming their password.
              </Notice>
            )}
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
              {owner ? 'Cancel' : 'Close'}
            </Button>
            {owner && (
              <Button disabled={busy} onClick={() => void save()}>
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
