import { CircleCheckBig, FileJson } from 'lucide-react';
import { type DragEvent, useEffect, useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog';
import type { Team } from '@/lib/account/api';
import {
  BOARD_LIMITS,
  type BoardImport,
  type BoardVisibility,
  cardHref,
  problemText,
  upload,
} from '@/lib/account/boards';
import { cn } from '@/lib/utils';
import { AppInput, AppSelect, FilePicker } from '../fields';
import { bytes } from '../ui';
import { VisibilityChoice } from './NewBoardDialog';
import { PartLabel } from './parts';

const counted = (count: number, word: string): string =>
  `${count} ${word}${count === 1 ? '' : 's'}`;

/** Makes a board from the JSON file that Trello, or another Runova board, exports. */
export function ImportDialog({
  open,
  teams,
  onClose,
}: {
  open: boolean;
  teams: Team[];
  /** Whether a board was made. */
  onClose: (made: boolean) => void;
}) {
  const ids = { name: useId(), team: useId() };
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [team, setTeam] = useState<number | null>(null);
  const [visibility, setVisibility] = useState<BoardVisibility>('team');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<BoardImport | null>(null);
  const [over, setOver] = useState(false);
  useEffect(() => {
    if (!open) return;
    setFile(null);
    setName('');
    setTeam(teams[0]?.id ?? null);
    setVisibility('team');
    setProblem(null);
    setMade(null);
  }, [open, teams]);

  const pick = (picked: File | undefined) => {
    if (!picked) return;
    const large = picked.size > BOARD_LIMITS.importBytes;
    setFile(large ? null : picked);
    setProblem(large ? 'That file is over 25 MB.' : null);
  };
  const drop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    pick(event.dataTransfer.files[0]);
  };
  const send = async () => {
    if (!file || team === null) return;
    setBusy(true);
    setProblem(null);
    const query = new URLSearchParams({
      teamId: String(team),
      ...(name.trim() && { name: name.trim() }),
      visibility,
    });
    const answer = await upload<BoardImport>(`/board-imports?${query}`, 'POST', file);
    setBusy(false);
    if (answer.ok) setMade(answer.value);
    else setProblem(problemText(answer.problem));
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose(made !== null)}>
      <DialogContent className="max-w-xl">
        <div className="flex items-center justify-between gap-3 py-3 pr-3 pl-5">
          <DialogTitle>{made ? `"${made.board.name}" is here` : 'Import a board'}</DialogTitle>
          <DialogClose />
        </div>
        {made ? (
          <>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-5 text-sm">
              <p className="flex items-center gap-2.5">
                <CircleCheckBig className="size-5 shrink-0 text-success" aria-hidden />
                It has {counted(made.lists, 'list')}, {counted(made.cards, 'card')} and{' '}
                {counted(made.comments, 'comment')}.
              </p>
              {made.notes.length > 0 && (
                <div>
                  <p className="mb-1.5 font-medium">What did not come along</p>
                  <ul className="list-disc space-y-1 pl-5 text-muted-foreground leading-relaxed">
                    {made.notes.map((note) => (
                      <li key={note}>{note}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 border-foreground/[0.07] border-t px-5 py-3.5">
              <Button variant="ghost" onClick={() => onClose(true)}>
                Stay here
              </Button>
              <Button asChild>
                <a href={cardHref(made.board.id)}>Open the board</a>
              </Button>
            </div>
          </>
        ) : (
          <form
            className="flex min-h-0 flex-1 flex-col"
            onSubmit={(event) => {
              event.preventDefault();
              void send();
            }}
          >
            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 pb-5">
              <p className="text-muted-foreground text-sm leading-relaxed">
                In Trello, open the board's menu, then "Print, export and share" and "Export as
                JSON". The export of a Runova board works too.
              </p>
              {/* biome-ignore lint/a11y/noStaticElementInteractions: the same as the button in it, for a file that is dragged */}
              <div
                className={cn(
                  'rounded-inner border border-foreground/20 border-dashed p-4 transition-colors',
                  over && 'border-primary bg-primary/10',
                )}
                onDragOver={(event) => {
                  event.preventDefault();
                  setOver(true);
                }}
                onDragLeave={() => setOver(false)}
                onDrop={drop}
              >
                {file && (
                  <p className="mb-3 flex items-center gap-2.5 text-sm">
                    <FileJson className="size-5 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="min-w-0 truncate font-medium">{file.name}</span>
                    <span className="shrink-0 text-muted-foreground text-xs">
                      {bytes(file.size)}
                    </span>
                  </p>
                )}
                <FilePicker
                  label={file ? 'Choose another file' : 'Choose a file'}
                  accept="application/json,.json"
                  multiple={false}
                  disabled={busy}
                  onPick={([picked]) => pick(picked)}
                />
              </div>
              <div>
                <PartLabel htmlFor={ids.name}>Name</PartLabel>
                <AppInput
                  id={ids.name}
                  value={name}
                  maxLength={BOARD_LIMITS.boardName}
                  placeholder="As in the file"
                  autoComplete="off"
                  onChange={(event) => setName(event.target.value)}
                />
              </div>
              {teams.length > 1 && (
                <div>
                  <PartLabel htmlFor={ids.team}>Team</PartLabel>
                  <AppSelect
                    id={ids.team}
                    value={String(team ?? '')}
                    onChange={(event) => setTeam(Number(event.target.value))}
                  >
                    {teams.map((each) => (
                      <option key={each.id} value={each.id}>
                        {each.name}
                      </option>
                    ))}
                  </AppSelect>
                </div>
              )}
              <VisibilityChoice value={visibility} onChange={setVisibility} disabled={busy} />
              {problem && (
                <p role="alert" className="text-destructive text-sm">
                  {problem}
                </p>
              )}
            </div>
            <div className="flex justify-end gap-2 border-foreground/[0.07] border-t px-5 py-3.5">
              <Button type="button" variant="ghost" disabled={busy} onClick={() => onClose(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!file || busy || team === null}>
                {busy ? 'Importing…' : 'Import the board'}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
