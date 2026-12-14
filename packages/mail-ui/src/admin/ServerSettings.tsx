import { type SubmitEvent, useState } from 'react';
import { Bell, CloudDownload, ExternalLink, Spinner } from '@/components/icons';
import { Chip, Notice, SectionCard } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { CopyButton } from '@/components/ui/copy-button';
import { SecretInput } from '@/components/ui/secret-input';
import { confirmDialog } from '@/stores/confirmStore';
import type { PushStatusDto, UpdateDto } from '../api/types';
import { Field } from '../parts/Field';
import { ago, count } from '../parts/format';
import {
  fieldErrors,
  isOwner,
  type MailHost,
  type UpdateStep,
  useChange,
  useMail,
  useRead,
} from '../parts/mail';
import { Loaded, Page } from '../parts/Page';

/** Notifications, and the version that runs. */
export function ServerSettings() {
  return (
    <Page
      title="Notifications and updates"
      description="How phones hear about new mail, and the version of this server."
    >
      <Notifications />
      <Updates />
    </Page>
  );
}

const PUSH = '/admin/push';

export function Notifications() {
  const push = useRead<PushStatusDto>(PUSH);
  return (
    <Loaded of={push} rows={1}>
      {(now) => <Push status={now} />}
    </Loaded>
  );
}

function Push({ status }: { status: PushStatusDto }) {
  const { me, openExternal } = useMail();
  const owner = isOwner(me);
  const [key, setKey] = useState('');
  const connect = useChange((client) => client.put<PushStatusDto>(PUSH, { key: key.trim() }), {
    refresh: [PUSH],
    done: 'Notifications are on.',
    quiet: true,
  });
  const disconnect = useChange((client) => client.delete<PushStatusDto>(PUSH), {
    refresh: [PUSH],
    done: 'Notifications are off.',
  });
  const wrong = fieldErrors(connect.error, ['key']);

  function submit(event: SubmitEvent) {
    event.preventDefault();
    connect.mutate(undefined, { onSuccess: () => setKey('') });
  }

  async function askToDisconnect() {
    const yes = await confirmDialog({
      title: 'Turn notifications off?',
      description: 'Phones hear nothing about new mail until you connect this server again.',
      confirmLabel: 'Turn them off',
      variant: 'destructive',
    });
    if (yes) disconnect.mutate();
  }

  return (
    <SectionCard
      headingLevel={2}
      icon={<Bell />}
      tone={status.problem ? 'warning' : 'primary'}
      title="Notifications"
      description="Phones are woken through runovahq.com. It learns that there is something new, and never who wrote or what."
      extra={
        <Chip tone={status.connected ? 'success' : 'neutral'} dot>
          {status.connected ? 'On' : 'Off'}
        </Chip>
      }
      actions={
        owner && status.connected ? (
          <Button
            size="sm"
            variant="danger"
            disabled={disconnect.isPending}
            onClick={askToDisconnect}
          >
            Turn off
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-4">
        {status.problem ? <Notice tone="warning">{status.problem}</Notice> : null}
        {status.connected ? (
          <p className="text-sm text-muted-foreground">
            {count(status.phones, 'phone listens', 'phones listen')}.{' '}
            {status.sentAt
              ? `The last push went out ${ago(status.sentAt)}.`
              : 'No push went out yet.'}
          </p>
        ) : owner ? (
          <form onSubmit={submit} className="space-y-4 text-sm">
            <div className="space-y-2">
              <p>
                <b className="font-semibold">1. Make a key</b> in your Runova account. It is free.
              </p>
              <Button type="button" variant="tint" onClick={() => openExternal(status.keysPage)}>
                Open your account <ExternalLink />
              </Button>
            </div>
            <Field label="2. Paste it here" error={wrong.key ?? wrong.rest}>
              {(control) => <SecretInput {...control} value={key} onChange={setKey} required />}
            </Field>
            <Button type="submit" disabled={connect.isPending || !key.trim()}>
              {connect.isPending ? 'Connecting' : 'Connect'}
            </Button>
          </form>
        ) : (
          <p className="text-sm text-muted-foreground">An owner can turn them on.</p>
        )}
      </div>
    </SectionCard>
  );
}

const UPDATE = '/admin/update';
const COMMAND = 'sudo runova-mail update';

const UPDATE_STEPS: Record<UpdateStep, string> = {
  backup: 'Making a backup',
  update: 'Putting the new version there',
  back: 'It did not start. Going back to the version before',
};

/** One press, where the screens are in the Runova app. */
function UpdateHere({
  version,
  step,
  start,
}: NonNullable<MailHost['update']> & { version: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="min-w-0 flex-1 basis-64" role="status">
        {step
          ? `${UPDATE_STEPS[step]}. Mail that comes in meanwhile is not lost.`
          : 'It makes a backup first, and goes back by itself when the new version does not start.'}
      </p>
      <Button size="sm" onClick={start} disabled={step !== null}>
        {step ? <Spinner className="motion-safe:animate-spin" /> : null}
        {step ? 'Updating' : `Update to ${version}`}
      </Button>
    </div>
  );
}

export function Updates() {
  const host = useMail();
  const update = useRead<UpdateDto>(UPDATE);
  const check = useChange((client) => client.post<UpdateDto>(`${UPDATE}/check`), {
    refresh: [UPDATE],
  });
  return (
    <Loaded of={update} rows={1}>
      {({ current, latest, notes, isNewer, checkedAt, problem, installedBy }) => (
        <SectionCard
          headingLevel={2}
          icon={<CloudDownload />}
          title="Updates"
          description={`Version ${current} runs here.${checkedAt ? ` Looked for a newer one ${ago(checkedAt)}.` : ''}`}
          extra={
            isNewer && latest ? (
              <Chip tone="primary">{latest} is there</Chip>
            ) : checkedAt && !problem ? (
              <Chip tone="success">Newest</Chip>
            ) : undefined
          }
          actions={
            <Button
              size="sm"
              variant="soft"
              disabled={check.isPending}
              onClick={() => check.mutate()}
            >
              {check.isPending ? 'Looking' : 'Look now'}
            </Button>
          }
        >
          {problem || isNewer ? (
            <div className="space-y-3 text-sm">
              {problem ? <Notice tone="warning">{problem}</Notice> : null}
              {isNewer ? (
                <>
                  {installedBy === 'runova' && host.update ? (
                    <UpdateHere version={latest ?? ''} {...host.update} />
                  ) : installedBy === 'runova' ? (
                    <p>
                      Update it in the Runova app, under Mail. It makes a backup first, and goes
                      back by itself when the new version does not start.
                    </p>
                  ) : (
                    <>
                      <p>
                        Run this on the server. It makes a backup first, and goes back by itself
                        when the new version does not start.
                      </p>
                      <p className="flex items-center gap-2 rounded-xl bg-foreground/[0.04] px-3 py-2 ring-1 ring-inset ring-foreground/[0.08]">
                        <code className="min-w-0 flex-1 select-all font-mono text-xs">
                          {COMMAND}
                        </code>
                        <CopyButton text={COMMAND} label="Copy the command" alwaysVisible />
                      </p>
                    </>
                  )}
                  {notes ? (
                    <details>
                      <summary className="w-fit cursor-pointer rounded-md text-xs text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                        What is new in {latest}
                      </summary>
                      <p className="mt-2 max-h-72 overflow-y-auto whitespace-pre-line text-xs leading-relaxed">
                        {notes}
                      </p>
                    </details>
                  ) : null}
                </>
              ) : null}
            </div>
          ) : null}
        </SectionCard>
      )}
    </Loaded>
  );
}
