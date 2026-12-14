import {
  Field,
  fieldErrors,
  Loaded,
  type MailboxDto,
  Page,
  Row,
  Rows,
  type RuleDto,
  useChange,
  useRead,
} from '@runova/mail-ui';
import { type SubmitEvent, useId, useState } from 'react';
import { Filter, Pencil, Plus, Trash2 } from '@/components/icons';
import { EmptyState } from '@/components/pageKit';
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
import { confirmDialog } from '@/stores/confirmStore';
import { IconAction } from '../bits';
import { useMailbox } from '../data';
import { folderName } from '../places';

type Rule = Omit<RuleDto, 'id'>;

const NEW: Rule = {
  name: '',
  fromContains: null,
  toContains: null,
  subjectContains: null,
  hasAttachment: null,
  moveToFolderId: null,
  addLabelId: null,
  markRead: false,
  star: false,
};

/** "If from has "kim" and has files: move to Trips, mark as read." */
function inWords(rule: RuleDto, { folders, labels }: MailboxDto): string {
  const folder = folders.find((one) => one.id === rule.moveToFolderId);
  const label = labels.find((one) => one.id === rule.addLabelId);
  const conditions = [
    rule.fromContains && `from has "${rule.fromContains}"`,
    rule.toContains && `to has "${rule.toContains}"`,
    rule.subjectContains && `subject has "${rule.subjectContains}"`,
    rule.hasAttachment === true && 'it has files',
    rule.hasAttachment === false && 'it has no files',
  ].filter(Boolean);
  const actions = [
    folder && `move to ${folderName(folder)}`,
    label && `label ${label.name}`,
    rule.markRead && 'mark as read',
    rule.star && 'star',
  ].filter(Boolean);
  return `If ${conditions.join(' and ')}: ${actions.join(', ') || 'nothing any more'}.`;
}

/** What is done with new mail before anybody sees it. */
export function Rules() {
  const rules = useRead<RuleDto[]>('/mail/rules');
  const box = useMailbox().data;
  const [open, setOpen] = useState<RuleDto | Rule | null>(null);
  const remove = useChange((client, rule: RuleDto) => client.delete(`/mail/rules/${rule.id}`), {
    refresh: ['/mail/rules'],
    done: (_, rule) => `${rule.name} is gone.`,
  });

  async function ask(rule: RuleDto) {
    const isSure = await confirmDialog({
      title: `Delete the rule ${rule.name}?`,
      description: 'Mail it sorted stays where it is.',
      confirmLabel: 'Delete',
      variant: 'destructive',
    });
    if (isSure) remove.mutate(rule);
  }

  return (
    <Page
      title="Rules"
      description="They sort new mail when it comes in. Spam is left alone."
      actions={
        <Button onClick={() => setOpen(NEW)}>
          <Plus /> New rule
        </Button>
      }
    >
      <Loaded of={rules}>
        {(list) =>
          list.length === 0 ? (
            <EmptyState
              card
              icon={Filter}
              title="No rules yet"
              description="Let invoices go to a folder of their own, or star what a customer writes."
            />
          ) : (
            <Rows label="Rules">
              {list.map((rule) => (
                <Row
                  key={rule.id}
                  icon={<Filter />}
                  title={rule.name}
                  detail={box ? inWords(rule, box) : null}
                  end={
                    <>
                      <IconAction label={`Change ${rule.name}`} onClick={() => setOpen(rule)}>
                        <Pencil />
                      </IconAction>
                      <IconAction label={`Delete ${rule.name}`} onClick={() => void ask(rule)}>
                        <Trash2 />
                      </IconAction>
                    </>
                  }
                />
              ))}
            </Rows>
          )
        }
      </Loaded>
      {open && box ? <RuleDialog start={open} box={box} onClose={() => setOpen(null)} /> : null}
    </Page>
  );
}

const TEXTS = [
  ['fromContains', 'From has'],
  ['toContains', 'To has'],
  ['subjectContains', 'Subject has'],
] as const;

const FLAGS = [
  ['markRead', 'Mark it as read'],
  ['star', 'Star it'],
] as const;

const SELECT = 'field-surface h-9 w-full cursor-pointer rounded-lg px-2.5 text-sm';

const tidy = (text: string | null): string | null => text?.trim() || null;

function RuleDialog({
  start,
  box,
  onClose,
}: {
  start: RuleDto | Rule;
  box: MailboxDto;
  onClose: () => void;
}) {
  const [rule, setRule] = useState<Rule>(start);
  const id = useId();
  const set = (change: Partial<Rule>) => setRule({ ...rule, ...change });
  const save = useChange(
    async (client) => {
      const request = {
        ...rule,
        name: rule.name.trim(),
        fromContains: tidy(rule.fromContains),
        toContains: tidy(rule.toContains),
        subjectContains: tidy(rule.subjectContains),
        id: undefined,
      };
      if ('id' in start) await client.put(`/mail/rules/${start.id}`, request);
      else await client.post('/mail/rules', request);
      onClose();
    },
    { refresh: ['/mail/rules'], quiet: true },
  );
  const wrong = fieldErrors(save.error, [
    'name',
    'fromContains',
    'toContains',
    'subjectContains',
    'moveToFolderId',
  ]);

  function submit(event: SubmitEvent) {
    event.preventDefault();
    save.mutate();
  }

  const targets = box.folders.filter(
    ({ kind }) => !['inbox', 'drafts', 'sent', 'spam'].includes(kind),
  );
  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{'id' in start ? 'Change the rule' : 'New rule'}</DialogTitle>
          <DialogDescription>
            Everything you fill in has to fit. What you leave empty does not matter.
          </DialogDescription>
        </DialogHeader>
        <form
          id="rule"
          onSubmit={submit}
          className="-mx-1 min-h-0 space-y-4 overflow-y-auto px-1 pb-1"
        >
          <Field label="Name" error={wrong.name}>
            {(control) => (
              <Input
                {...control}
                required
                autoFocus
                value={rule.name}
                onChange={(event) => set({ name: event.target.value })}
              />
            )}
          </Field>
          <fieldset className="space-y-3">
            <legend className="text-sm font-semibold">If a letter</legend>
            {TEXTS.map(([name, label]) => (
              <Field key={name} label={label} error={wrong[name]}>
                {(control) => (
                  <Input
                    {...control}
                    value={rule[name] ?? ''}
                    onChange={(event) => set({ [name]: event.target.value })}
                  />
                )}
              </Field>
            ))}
            <Field label="Files">
              {(control) => (
                <select
                  {...control}
                  className={SELECT}
                  value={String(rule.hasAttachment)}
                  onChange={({ target: { value } }) =>
                    set({ hasAttachment: value === 'null' ? null : value === 'true' })
                  }
                >
                  <option value="null">Does not matter</option>
                  <option value="true">Has files</option>
                  <option value="false">Has no files</option>
                </select>
              )}
            </Field>
          </fieldset>
          <fieldset className="space-y-3">
            <legend className="text-sm font-semibold">Then</legend>
            <Field label="Move it to" error={wrong.moveToFolderId}>
              {(control) => (
                <select
                  {...control}
                  className={SELECT}
                  value={rule.moveToFolderId ?? ''}
                  onChange={(event) => set({ moveToFolderId: event.target.value || null })}
                >
                  <option value="">Leave it in the inbox</option>
                  {targets.map((folder) => (
                    <option key={folder.id} value={folder.id}>
                      {folderName(folder)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="Give it the label">
              {(control) => (
                <select
                  {...control}
                  className={SELECT}
                  value={rule.addLabelId ?? ''}
                  onChange={(event) => set({ addLabelId: event.target.value || null })}
                >
                  <option value="">None</option>
                  {box.labels.map((label) => (
                    <option key={label.id} value={label.id}>
                      {label.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <div className="flex flex-wrap gap-x-6 gap-y-2">
              {FLAGS.map(([name, label]) => (
                <div key={name} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    id={`${id}-${name}`}
                    checked={rule[name]}
                    onCheckedChange={(isOn) => set({ [name]: isOn === true })}
                  />
                  <label htmlFor={`${id}-${name}`} className="cursor-pointer">
                    {label}
                  </label>
                </div>
              ))}
            </div>
          </fieldset>
          {wrong.rest ? (
            <p role="alert" className="text-xs text-destructive">
              {wrong.rest}
            </p>
          ) : null}
        </form>
        <DialogFooter>
          <Button variant="soft" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="rule" disabled={save.isPending}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
