import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

const KEYS: [group: string, keys: [key: string, does: string][]][] = [
  [
    'Go',
    [
      ['j / k', 'Next and previous conversation'],
      ['o or Enter', 'Open it'],
      ['u or Esc', 'Back to the list'],
      ['/', 'Search'],
      ['g then i', 'Inbox'],
      ['g then s', 'Starred'],
      ['g then t', 'Sent'],
      ['g then d', 'Drafts'],
      ['g then e', 'Archive'],
      ['g then a', 'All mail'],
    ],
  ],
  [
    'Sort',
    [
      ['x', 'Choose it'],
      ['e', 'Archive'],
      ['#', 'Move to the trash'],
      ['!', 'Spam'],
      ['s', 'Star'],
      ['Shift+I', 'Mark as read'],
      ['Shift+U', 'Mark as unread'],
      ['v', 'Move to a folder'],
      ['l', 'Labels'],
      ['z', 'Undo'],
    ],
  ],
  [
    'Write',
    [
      ['c', 'New message'],
      ['r', 'Reply'],
      ['a', 'Reply to all'],
      ['f', 'Forward'],
      ['Ctrl+Enter', 'Send'],
    ],
  ],
];

/** Every key there is. */
export function Help({ onClose }: { onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Keys</DialogTitle>
          <DialogDescription>They work wherever you are not typing.</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 gap-6 overflow-y-auto sm:columns-2">
          {KEYS.map(([group, keys]) => (
            <section key={group} className="mb-4 break-inside-avoid">
              <h3 className="mb-1.5 text-xs font-semibold text-muted-foreground">{group}</h3>
              <dl className="space-y-1">
                {keys.map(([key, does]) => (
                  <div key={key} className="flex items-center justify-between gap-3 text-[13px]">
                    <dd>{does}</dd>
                    <dt className="order-last shrink-0">
                      <kbd className="rounded-md bg-foreground/[0.07] px-1.5 py-0.5 font-sans text-[11px] text-foreground/80">
                        {key}
                      </kbd>
                    </dt>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
