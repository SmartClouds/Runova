import { coreErrorMessage } from '@shared/coreErrors';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { queryKeys } from '@/lib/queryKeys';
import { confirmDialog } from '@/stores/confirmStore';
import { SSH_TEXT } from './sshText';

/**
 * T031's Block, shared by the attempts card and the sign-in details (T033): it says what a block
 * does and asks first, blocks the address at the firewall, then reads the SSH guard again.
 * `busy` is the address being blocked.
 */
export function useSshBlock(serverId: string) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);

  async function block(address: string, minutes: number, reason: string): Promise<boolean> {
    const confirmed = await confirmDialog({
      title: SSH_TEXT.blockTitle(address),
      description: SSH_TEXT.blockBody(address, minutes),
      confirmLabel: 'Block',
      variant: 'destructive',
    });
    if (!confirmed) return false;
    setBusy(address);
    try {
      const result = await window.runova.deploySshGuard.block({ serverId, address, reason });
      if (result.problems.length > 0) {
        toast.error(result.problems.join(' '));
        return false;
      }
      toast.success(SSH_TEXT.blocked(result.blocked?.address ?? address));
      void queryClient.invalidateQueries({ queryKey: queryKeys.deploySshGuard(serverId) });
      return true;
    } catch (error) {
      toast.error(coreErrorMessage(error));
      return false;
    } finally {
      setBusy(null);
    }
  }

  return { busy, block };
}
