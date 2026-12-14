import {
  Field,
  fieldErrors,
  Loaded,
  Page,
  Row,
  Rows,
  type SenderDto,
  useChange,
  useRead,
} from '@runova/mail-ui';
import { type SubmitEvent, useState } from 'react';
import { Ban, CircleCheck, Trash2 } from '@/components/icons';
import { Chip, EmptyState, PillTabs, SectionCard } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { IconAction } from '../bits';

/** Whose mail always goes to spam, and whose never does. */
export function Senders() {
  const senders = useRead<SenderDto[]>('/mail/senders');
  const [sender, setSender] = useState('');
  const [kind, setKind] = useState<'block' | 'allow'>('block');
  const add = useChange(
    async (client) => {
      await client.post('/mail/senders', { sender: sender.trim(), allow: kind === 'allow' });
      setSender('');
    },
    { refresh: ['/mail/senders'], quiet: true },
  );
  const remove = useChange((client, one: SenderDto) => client.delete(`/mail/senders/${one.id}`), {
    refresh: ['/mail/senders'],
    done: (_, one) => `${one.sender} is off the list.`,
  });
  const wrong = fieldErrors(add.error, ['sender']);

  function submit(event: SubmitEvent) {
    event.preventDefault();
    add.mutate();
  }

  return (
    <Page
      title="Senders"
      description="Mail from a blocked sender goes to spam. Mail from a trusted one does not, unless somebody forges their address."
    >
      <SectionCard headingLevel={2} icon={<Ban />} title="Add a sender">
        <form onSubmit={submit} className="flex flex-wrap items-start gap-2">
          <Field
            label="Address or domain"
            className="min-w-56 max-w-md flex-1"
            hint="Such as kim@example.org, or example.org for everybody there."
            error={wrong.sender ?? wrong.rest}
          >
            {(control) => (
              <Input
                {...control}
                required
                autoComplete="off"
                value={sender}
                onChange={(event) => setSender(event.target.value)}
              />
            )}
          </Field>
          <div className="flex items-center gap-2 sm:mt-6.5">
            <PillTabs
              id="sender-kind"
              label="What to do"
              kind="toggle"
              items={[
                { value: 'block', label: 'Block' },
                { value: 'allow', label: 'Trust' },
              ]}
              value={kind}
              onChange={setKind}
            />
            <Button type="submit" disabled={add.isPending || !sender.trim()}>
              Add
            </Button>
          </div>
        </form>
      </SectionCard>
      <Loaded of={senders}>
        {(list) =>
          list.length === 0 ? (
            <EmptyState
              card
              icon={Ban}
              title="Nobody is on the list"
              description="You can also block somebody from the menu of their letter."
            />
          ) : (
            <Rows label="Senders">
              {list.map((one) => (
                <Row
                  key={one.id}
                  icon={one.allow ? <CircleCheck /> : <Ban />}
                  title={one.sender}
                  badges={
                    <Chip tone={one.allow ? 'success' : 'destructive'}>
                      {one.allow ? 'Trusted' : 'Blocked'}
                    </Chip>
                  }
                  end={
                    <IconAction label={`Remove ${one.sender}`} onClick={() => remove.mutate(one)}>
                      <Trash2 />
                    </IconAction>
                  }
                />
              ))}
            </Rows>
          )
        }
      </Loaded>
    </Page>
  );
}
