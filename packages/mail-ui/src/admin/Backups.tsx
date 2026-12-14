import { type SubmitEvent, useState } from 'react';
import { Archive, CloudUpload, Download, Key } from '@/components/icons';
import { Chip, EmptyState, Notice, SectionCard } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { ProgressBar } from '@/components/ui/progress-bar';
import { confirmDialog } from '@/stores/confirmStore';
import type { BackupDto, BackupsDto, PlaceDto, RecoveryKeyDto } from '../api/types';
import { ago, bytes, dateTime } from '../parts/format';
import { fieldErrors, useChange, useRead } from '../parts/mail';
import { Loaded, Page } from '../parts/Page';
import { Row, Rows } from '../parts/Rows';
import { ShownOnce } from '../parts/ShownOnce';
import { emptyPlace, PLACE_FIELDS, PlaceFields } from './PlaceFields';

const BACKUPS = '/admin/backups';

/** Backups: what there is, the key that opens them, and a place away from this server. */
export function Backups() {
  const backups = useRead<BackupsDto>(BACKUPS, undefined, {
    every: (now) => (now?.running ? 1500 : false),
  });
  const start = useChange((client) => client.post(BACKUPS), { refresh: [BACKUPS] });
  return (
    <Page
      title="Backups"
      description="The server makes one every night. They are encrypted, and only the recovery key opens them."
      actions={
        <Button
          size="sm"
          disabled={!backups.data || backups.data.running !== null || start.isPending}
          onClick={() => start.mutate()}
        >
          <Archive /> {backups.data?.running ? 'A backup is running' : 'Back up now'}
        </Button>
      }
    >
      <Loaded of={backups}>
        {(now) => (
          <>
            <Running running={now.running} />
            {now.lastProblem ? (
              <Notice tone="destructive">The last backup did not work. {now.lastProblem}</Notice>
            ) : null}
            <TheKey shownAt={now.keyShownAt} />
            <Elsewhere
              key={now.place?.endpoint}
              place={now.place}
              problem={now.placeProblem}
              lastCompleteAt={now.lastCompleteAt}
            />
            {now.items.length === 0 ? (
              <EmptyState
                card
                icon={Archive}
                title="No backup yet"
                description="The first one is made tonight, or when you press Back up now."
              />
            ) : (
              <Rows label="Backups">
                {now.items.map((backup) => (
                  <Backup key={backup.name} backup={backup} />
                ))}
              </Rows>
            )}
          </>
        )}
      </Loaded>
    </Page>
  );
}

function Running({ running }: { running: BackupsDto['running'] }) {
  if (!running) return null;
  const copying = running.step === 'files' && running.total > 0;
  return (
    <div className="glass space-y-2 rounded-[calc(var(--radius)+2px)] p-4" role="status">
      <p className="text-sm">
        {copying
          ? `Copying mail files: ${running.done.toLocaleString('en')} of ${running.total.toLocaleString('en')}`
          : 'Making a copy of the database'}
      </p>
      <ProgressBar
        label="Backup"
        live
        value={copying ? (running.done / running.total) * 100 : null}
      />
    </div>
  );
}

function Backup({ backup }: { backup: BackupDto }) {
  const save = useChange((client) => client.save(`${BACKUPS}/${backup.name}`, backup.name));
  return (
    <Row
      icon={<Archive />}
      title={dateTime(backup.at)}
      badges={
        <>
          {backup.here ? <Chip>On this server</Chip> : null}
          {backup.there ? <Chip tone="success">Elsewhere</Chip> : null}
        </>
      }
      detail={`${bytes(backup.size)}, ${ago(backup.at)}`}
      end={
        <Button
          size="sm"
          variant="soft"
          aria-label={`Download the backup of ${dateTime(backup.at)}`}
          disabled={save.isPending}
          onClick={() => save.mutate()}
        >
          <Download /> Download
        </Button>
      }
    />
  );
}

function TheKey({ shownAt }: { shownAt: number | null }) {
  const [key, setKey] = useState<string | null>(null);
  const show = useChange((client) => client.post<RecoveryKeyDto>(`${BACKUPS}/key`), {
    refresh: [BACKUPS],
  });
  return (
    <>
      <SectionCard
        headingLevel={2}
        icon={<Key />}
        tone={shownAt ? 'primary' : 'warning'}
        title="Recovery key"
        description={
          shownAt
            ? `Somebody looked at it ${ago(shownAt)}. Keep it where this server is not.`
            : 'Nobody has saved it yet. Without it, no backup can ever be opened.'
        }
        actions={
          <Button
            size="sm"
            variant={shownAt ? 'soft' : 'default'}
            disabled={show.isPending}
            onClick={() => show.mutate(undefined, { onSuccess: (made) => setKey(made.key) })}
          >
            Show the key
          </Button>
        }
      />
      <ShownOnce
        title="The recovery key"
        description="Write it down or put it in a password manager, and not on this server. Whoever has it and a backup can read all the mail."
        name="recovery key"
        secret={key}
        onDone={() => setKey(null)}
      />
    </>
  );
}

function Elsewhere({
  place,
  problem,
  lastCompleteAt,
}: {
  place: PlaceDto | null;
  problem: string | null;
  lastCompleteAt: number | null;
}) {
  const [changing, setChanging] = useState(false);
  const [draft, setDraft] = useState(() => emptyPlace(place));
  const set = useChange((client) => client.put<PlaceDto>(`${BACKUPS}/place`, draft), {
    refresh: [BACKUPS],
    done: 'Backups go there from now on.',
    quiet: true,
  });
  const forget = useChange((client) => client.delete(`${BACKUPS}/place`), {
    refresh: [BACKUPS],
    done: 'Backups stay on this server now.',
  });
  const wrong = fieldErrors(set.error, PLACE_FIELDS);

  function submit(event: SubmitEvent) {
    event.preventDefault();
    set.mutate(undefined, {
      onSuccess: () => {
        setDraft(emptyPlace(place));
        setChanging(false);
      },
    });
  }

  async function askToForget() {
    const yes = await confirmDialog({
      title: 'Stop the backups to this place?',
      description:
        'What is there stays there. Without another place, the mail files are only on this server.',
      confirmLabel: 'Stop them',
      variant: 'destructive',
    });
    if (yes) forget.mutate();
  }

  return (
    <SectionCard
      headingLevel={2}
      icon={<CloudUpload />}
      tone={problem ? 'destructive' : place ? 'primary' : 'warning'}
      title="Another place"
      description={
        place
          ? `Everything also goes to ${place.bucket} at ${hostOf(place.endpoint)}. ${
              lastCompleteAt ? `It was complete ${ago(lastCompleteAt)}.` : 'It is not complete yet.'
            }`
          : 'Backups on this server hold the settings and the list of messages. The mail files themselves are only safe once they go somewhere else.'
      }
      actions={
        <>
          {place ? (
            <Button size="sm" variant="danger" disabled={forget.isPending} onClick={askToForget}>
              Stop
            </Button>
          ) : null}
          <Button size="sm" variant="soft" onClick={() => setChanging(!changing)}>
            {changing ? 'Cancel' : place ? 'Change' : 'Choose a place'}
          </Button>
        </>
      }
    >
      {problem || changing ? (
        <div className="space-y-4">
          {problem ? <Notice tone="destructive">{problem}</Notice> : null}
          {changing ? (
            <form onSubmit={submit} className="space-y-4">
              <PlaceFields
                place={draft}
                onChange={setDraft}
                errors={wrong}
                keepsKey={place !== null}
              />
              {wrong.rest ? (
                <p role="alert" className="text-xs text-destructive">
                  {wrong.rest}
                </p>
              ) : null}
              <Button type="submit" disabled={set.isPending}>
                {set.isPending ? 'Trying it' : 'Use this place'}
              </Button>
            </form>
          ) : null}
        </div>
      ) : null}
    </SectionCard>
  );
}

const hostOf = (endpoint: string): string => {
  try {
    return new URL(endpoint).host;
  } catch {
    return endpoint;
  }
};
