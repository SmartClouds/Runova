import { Braces, Copy, ExternalLink, Link2, Link2Off, Table2 } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toast';
import { type BoardProblem, type BoardShare, problemText, transport } from '@/lib/account/boards';
import { AppInput } from '../fields';
import { LoadFailure, relativeTime, Shimmer } from '../ui';
import { useConfirm } from './Confirm';
import { useBoard } from './context';

/** The link that shows the board to anyone who has it. */
export function ShareBoard() {
  const { content, store } = useBoard();
  const path = `/boards/${content.board.id}/shares/current`;
  // Null is off, and undefined is not known yet.
  const [share, setShare] = useState<BoardShare | null | undefined>();
  const [problem, setProblem] = useState<BoardProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const [again, setAgain] = useState(0);
  const { ask, dialog } = useConfirm();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `again` is a person asking once more
  useEffect(() => {
    void transport.request<BoardShare>(path).then((answer) => {
      if (answer.ok) setShare(answer.value);
      else if (answer.problem.status === 404) setShare(null);
      setProblem(answer.ok || answer.problem.status === 404 ? null : answer.problem);
    });
  }, [path, again]);

  const change = async (on: boolean) => {
    setBusy(true);
    const answer = await transport.request<BoardShare | null>(path, {
      method: on ? 'PUT' : 'DELETE',
    });
    setBusy(false);
    if (!answer.ok) {
      toast(problemText(answer.problem), { tone: 'problem' });
      return;
    }
    setShare(on ? answer.value : null);
    void store.refresh();
  };
  const turnOff = async () => {
    const yes = await ask({
      title: 'Turn off the link?',
      text: 'It stops working at once, for everyone who has it. A new link will be another one.',
      confirm: 'Turn off the link',
      danger: true,
    });
    if (yes) await change(false);
  };

  if (problem) return <LoadFailure problem={problem} retry={() => setAgain(again + 1)} />;
  if (share === undefined) return <Shimmer />;
  return (
    <div className="space-y-4 text-sm">
      <p className="text-muted-foreground leading-relaxed">
        {share
          ? 'Anyone who has this link can read the board, without an account.'
          : 'A link shows this board to people outside the team, without an account. They can read it and change nothing.'}
      </p>
      {share ? (
        <>
          {share.url ? (
            <div className="flex gap-2">
              <AppInput
                aria-label="Link"
                readOnly
                value={share.url}
                className="font-mono text-xs"
                onFocus={(event) => event.target.select()}
              />
              <Button
                onClick={() =>
                  void navigator.clipboard
                    .writeText(share.url ?? '')
                    .then(() => toast('The link is on your clipboard.'))
                }
              >
                <Copy aria-hidden />
                Copy
              </Button>
            </div>
          ) : (
            <p className="text-warning">
              The link works, but it can not be shown any more. Turn it off and on for a new one.
            </p>
          )}
          <p className="text-muted-foreground text-xs">
            Made {relativeTime(share.createdAt)}
            {share.createdByName && ` by ${share.createdByName}`}.
          </p>
          <div className="flex gap-2">
            {share.url && (
              <Button asChild size="sm" variant="ghost">
                <a href={share.url} target="_blank" rel="noopener noreferrer">
                  <ExternalLink aria-hidden />
                  See what they see
                </a>
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              className="text-destructive hover:text-destructive"
              disabled={busy}
              onClick={() => void turnOff()}
            >
              <Link2Off aria-hidden />
              Turn it off
            </Button>
          </div>
        </>
      ) : (
        <Button disabled={busy} onClick={() => void change(true)}>
          <Link2 aria-hidden />
          Make a link
        </Button>
      )}
      <div className="rounded-inner bg-foreground/[0.04] p-3.5 text-xs leading-relaxed">
        <p className="mb-1 font-medium">What the link shows</p>
        <p className="text-muted-foreground">
          Lists, and cards with their descriptions, dates, labels, checklists, pictures and links.
          Not who is on a card, comments, activity or other files. Search engines are told to leave
          it out.
        </p>
      </div>
      {dialog}
    </div>
  );
}

function Download({
  href,
  icon,
  name,
  children,
}: {
  href: string;
  icon: ReactNode;
  name: string;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      download
      className="flex items-start gap-3 rounded-inner bg-foreground/[0.04] p-3.5 ring-1 ring-foreground/[0.08] ring-inset transition-[box-shadow,background-color] duration-[120ms] hover:bg-foreground/[0.07] hover:ring-foreground/25 [&>svg]:mt-0.5 [&>svg]:size-5 [&>svg]:shrink-0 [&>svg]:text-muted-foreground"
    >
      {icon}
      <span>
        <span className="block font-medium text-sm">{name}</span>
        <span className="mt-0.5 block text-muted-foreground text-xs leading-relaxed">
          {children}
        </span>
      </span>
    </a>
  );
}

/** The board as a file. */
export function ExportBoard() {
  const { content } = useBoard();
  const path = `/api/v1/boards/${content.board.id}/exports`;
  return (
    <div className="space-y-2.5">
      <Download href={`${path}/json`} icon={<Braces aria-hidden />} name="JSON, everything">
        Lists, cards, checklists and comments, archived ones too. It can be imported again as a new
        board. Files stay here.
      </Download>
      <Download href={`${path}/csv`} icon={<Table2 aria-hidden />} name="CSV, for a spreadsheet">
        A row for each card, with its list, people, labels, dates and fields.
      </Download>
    </div>
  );
}
