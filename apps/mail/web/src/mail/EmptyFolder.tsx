import { useChange } from '@runova/mail-ui';
import { Button } from '@/components/ui/button';
import { confirmDialog } from '@/stores/confirmStore';
import { useDesk } from './desk';

/** Deletes everything in spam or the trash, after a question. */
export function EmptyFolder() {
  const { place, open } = useDesk();
  const empty = useChange((client) => client.post(`/mail/folders/${place.folder?.id}/empty`), {
    refresh: ['/mail'],
    done: `${place.title} is empty.`,
  });

  async function ask() {
    const isSure = await confirmDialog({
      title: `Delete everything in ${place.title}?`,
      description: 'Nobody can get it back after that.',
      confirmLabel: 'Delete everything',
      variant: 'destructive',
    });
    if (!isSure) return;
    open(null);
    empty.mutate();
  }

  return (
    <Button variant="danger" size="sm" disabled={empty.isPending} onClick={() => void ask()}>
      Empty
    </Button>
  );
}
