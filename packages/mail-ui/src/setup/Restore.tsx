import { useQuery } from '@tanstack/react-query';
import { type SubmitEvent, useEffect, useState } from 'react';
import { Notice } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { Input } from '@/components/ui/input';
import { ProgressBar } from '@/components/ui/progress-bar';
import { AuthCard } from '../account/AuthCard';
import { emptyPlace, PLACE_FIELDS, PlaceFields } from '../admin/PlaceFields';
import { type MailClient, MailProblem } from '../api/client';
import type { BackupDto, HealthDto, RestoreStateDto } from '../api/types';
import { Field } from '../parts/Field';
import { bytes, count, dateTime } from '../parts/format';
import { fieldErrors } from '../parts/mail';
import { CODE_HINT } from './FirstOwner';

/** Makes an empty server the one that is in a backup. */
export function Restore({
  client,
  onBack,
  onDone,
}: {
  client: MailClient;
  onBack: () => void;
  onDone: () => void;
}) {
  const [code, setCode] = useState('');
  const [place, setPlace] = useState(() => emptyPlace());
  const [found, setFound] = useState<BackupDto[] | null>(null);
  const [name, setName] = useState('');
  const [key, setKey] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState(false);

  const inPlace = fieldErrors(
    error,
    PLACE_FIELDS.map((field) => `place.${field}` as const),
  );
  const wrong = fieldErrors(error, ['code', 'key', 'name', ...PLACE_FIELDS]);

  async function attempt(run: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await run();
    } catch (caught) {
      setError(caught);
    }
    setBusy(false);
  }

  const find = (event: SubmitEvent) => {
    event.preventDefault();
    void attempt(async () => {
      const backups = await client.post<BackupDto[]>('/setup/backups', { code, place });
      setFound(backups);
      setName(backups[0]?.name ?? '');
    });
  };

  const start = (allowMissing: boolean) =>
    attempt(async () => {
      await client.post('/setup/restore', { code, place, key: key.trim(), name, allowMissing });
      setRunning(true);
    });

  if (running) {
    return (
      <Progress
        client={client}
        onDone={onDone}
        onBack={() => setRunning(false)}
        onWithoutMissing={() => {
          setRunning(false);
          void start(true);
        }}
      />
    );
  }

  const said = Object.values({ ...inPlace, ...wrong }).some(
    (words) => words && words !== wrong.rest,
  );
  const rest = said ? undefined : wrong.rest;
  return (
    <AuthCard
      wide
      title="Restore a backup"
      description="This server becomes the one in the backup, with its people, its mail and its settings."
      footer={
        <Button variant="ghost" size="sm" onClick={onBack}>
          Set up a new server instead
        </Button>
      }
    >
      {found && found.length > 0 ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void start(false);
          }}
          className="space-y-4"
        >
          <Field label="Backup" error={wrong.name}>
            {(control) => (
              <Combobox
                id={control.id}
                value={name}
                onChange={setName}
                options={found.map((backup) => ({
                  value: backup.name,
                  label: dateTime(backup.at),
                  hint: bytes(backup.size),
                }))}
              />
            )}
          </Field>
          <Field
            label="Recovery key"
            hint="You saved it when the backups were set up."
            error={wrong.key ?? rest}
          >
            {(control) => (
              <Input
                {...control}
                value={key}
                onChange={(event) => setKey(event.target.value)}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                className="font-mono"
                autoFocus
                required
              />
            )}
          </Field>
          <div className="flex gap-2">
            <Button type="submit" disabled={busy || !key.trim() || !name}>
              {busy ? 'Starting' : 'Restore'}
            </Button>
            <Button type="button" variant="soft" onClick={() => setFound(null)}>
              Back
            </Button>
          </div>
        </form>
      ) : (
        <form onSubmit={find} className="space-y-4">
          <Field label="Setup code" hint={CODE_HINT} error={wrong.code}>
            {(control) => (
              <Input
                {...control}
                value={code}
                onChange={(event) => setCode(event.target.value)}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                className="font-mono"
                autoFocus
                required
              />
            )}
          </Field>
          <PlaceFields
            place={place}
            onChange={setPlace}
            errors={Object.fromEntries(
              PLACE_FIELDS.map((field) => [field, inPlace[`place.${field}`] ?? wrong[field]]),
            )}
          />
          {found ? <Notice tone="warning">There is no backup at this place.</Notice> : null}
          {rest ? (
            <p role="alert" className="text-xs text-destructive">
              {rest}
            </p>
          ) : null}
          <Button type="submit" disabled={busy}>
            {busy ? 'Looking' : 'Find my backups'}
          </Button>
        </form>
      )}
    </AuthCard>
  );
}

const STEPS: Record<string, string> = {
  snapshot: 'Opening the backup',
  files: 'Bringing the mail files back',
  ready: 'Starting again with your data',
};

/** Follows the restore, and then waits until the server is back as the one it was. */
function Progress({
  client,
  onDone,
  onBack,
  onWithoutMissing,
}: {
  client: MailClient;
  onDone: () => void;
  onBack: () => void;
  onWithoutMissing: () => void;
}) {
  const state = useQuery({
    queryKey: [client.id, '/setup/restore'],
    queryFn: async ({ signal }) => {
      try {
        return await client.get<RestoreStateDto>('/setup/restore', undefined, signal);
      } catch (error) {
        // It stops to start again, and afterwards the route is closed, because there is an owner.
        if (!(error instanceof MailProblem)) throw error;
        const { setupRequired } = await client.get<HealthDto>('/health', undefined, signal);
        if (!setupRequired) return 'restored' as const;
        throw error;
      }
    },
    refetchInterval: 1000,
    refetchIntervalInBackground: true,
    retry: false,
    gcTime: 0,
  }).data;

  useEffect(() => {
    if (state === 'restored') onDone();
  }, [state, onDone]);

  const now = state === 'restored' ? undefined : state;
  if (now?.problem) {
    return (
      <AuthCard wide title="The backup was not restored" description="Nothing was changed here.">
        <div className="space-y-4">
          <Notice tone="destructive">{now.problem}</Notice>
          {now.missing > 0 ? (
            <p className="text-sm">
              {count(now.missing, 'mail file is', 'mail files are')} not at the place. You can go on
              without {now.missing === 1 ? 'it' : 'them'}, and those messages have no text then.
            </p>
          ) : null}
          <div className="flex gap-2">
            <Button variant="soft" onClick={onBack}>
              Back
            </Button>
            {now.missing > 0 ? (
              <Button onClick={onWithoutMissing}>Go on without them</Button>
            ) : null}
          </div>
        </div>
      </AuthCard>
    );
  }

  const counting = now && now.total > 0 && !now.isReady;
  return (
    <AuthCard
      title="Restoring your server"
      description="You can leave this page. It goes on by itself."
    >
      <div className="space-y-2" role="status">
        <p className="text-sm">
          {now?.isReady ? STEPS.ready : (STEPS[now?.step ?? ''] ?? STEPS.ready)}
          {counting
            ? `: ${now.done.toLocaleString('en')} of ${now.total.toLocaleString('en')}`
            : ''}
        </p>
        <ProgressBar label="Restore" live value={counting ? (now.done / now.total) * 100 : null} />
      </div>
    </AuthCard>
  );
}
