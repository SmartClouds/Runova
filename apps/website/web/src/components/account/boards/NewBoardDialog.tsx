import { Lock, Plus, Users } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog';
import type { Team } from '@/lib/account/api';
import {
  BOARD_LIMITS,
  type BoardSummary,
  type BoardTemplate,
  type BoardVisibility,
  background,
  cardHref,
  problemText,
  transport,
} from '@/lib/account/boards';
import { cn } from '@/lib/utils';
import { AppInput, AppRadio, AppSelect } from '../fields';
import { BackgroundPicker } from './BackgroundPicker';
import { PartLabel } from './parts';

const BLANK = ['To do', 'Doing', 'Done'];

/** A few words of what a board made from a template looks like. */
function TemplateTile({
  name,
  about,
  lists,
  look,
  picked,
  onPick,
}: {
  name: string;
  about: string;
  lists: string[];
  look: string;
  picked: boolean;
  onPick: () => void;
}) {
  const { image, base } = background(look);
  return (
    <button
      type="button"
      aria-pressed={picked}
      onClick={onPick}
      className={cn(
        'group/tile flex flex-col overflow-hidden rounded-inner bg-foreground/[0.04] text-left outline-1 outline-foreground/10 -outline-offset-1 transition-[outline-color] duration-[120ms] hover:outline-foreground/30',
        picked && 'outline-2 outline-primary -outline-offset-2 hover:outline-primary',
      )}
    >
      <span
        aria-hidden
        className="block h-14 w-full p-2.5"
        style={{ backgroundImage: image, backgroundColor: base }}
      >
        <svg aria-hidden="true" className="h-full w-full fill-white/25">
          {/* More than five would only be stripes. */}
          {lists.slice(0, 5).map((_, index) => (
            <rect
              // biome-ignore lint/suspicious/noArrayIndexKey: a drawing, not a list of things
              key={index}
              x={`${index * 20.5}%`}
              width="18%"
              height={`${[100, 60, 80, 45, 70][index]}%`}
              rx="3"
            />
          ))}
        </svg>
      </span>
      <span className="px-3 pt-2 pb-2.5">
        <span className="block font-medium text-sm">{name}</span>
        <span className="mt-0.5 line-clamp-2 block text-muted-foreground text-xs leading-snug">
          {about}
        </span>
      </span>
    </button>
  );
}

export function NewBoardDialog({
  open,
  teams,
  teamId,
  onClose,
  navigate = (href) => window.location.assign(href),
}: {
  open: boolean;
  /** Those the person may make boards in. */
  teams: Team[];
  /** The team to start with. */
  teamId: number | null;
  onClose: () => void;
  navigate?: (href: string) => void;
}) {
  const ids = { name: useId(), team: useId() };
  const [templates, setTemplates] = useState<BoardTemplate[]>([]);
  const [template, setTemplate] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [team, setTeam] = useState<number | null>(teamId);
  const [visibility, setVisibility] = useState<BoardVisibility>('team');
  const [look, setLook] = useState('slate');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTeam(teamId ?? teams[0]?.id ?? null);
    setName('');
    setTemplate(null);
    setVisibility('team');
    setLook('slate');
    setProblem(null);
    void transport.request<{ items: BoardTemplate[] }>('/board-templates').then((answer) => {
      // Without them a blank board can still be made.
      if (answer.ok) setTemplates(answer.value.items);
    });
  }, [open, teamId, teams]);

  const picked = templates.find((each) => each.key === template);
  const create = async (event: { preventDefault(): void }) => {
    event.preventDefault();
    const title = name.trim() || picked?.name;
    if (!title || team === null) {
      setProblem('Give the board a name.');
      return;
    }
    setBusy(true);
    const answer = await transport.request<BoardSummary>('/boards', {
      method: 'POST',
      body: {
        teamId: team,
        name: title,
        visibility,
        background: look,
        ...(template ? { template } : { lists: BLANK }),
      },
    });
    if (answer.ok) {
      navigate(cardHref(answer.value.id));
      return;
    }
    setBusy(false);
    setProblem(problemText(answer.problem));
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-2xl">
        <form onSubmit={create} className="flex min-h-0 flex-col">
          <div className="flex items-center justify-between gap-3 py-3 pr-3 pl-5">
            <DialogTitle>New board</DialogTitle>
            <DialogClose />
          </div>
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 pb-5">
            <div>
              <PartLabel htmlFor={ids.name}>Name</PartLabel>
              <AppInput
                id={ids.name}
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={picked?.name ?? 'Website launch'}
                maxLength={BOARD_LIMITS.boardName}
                autoComplete="off"
                autoFocus
                aria-invalid={problem ? true : undefined}
              />
            </div>
            <div>
              <PartLabel>Start from</PartLabel>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <TemplateTile
                  name="Blank board"
                  about="To do, Doing and Done, ready to change."
                  lists={BLANK}
                  look="slate"
                  picked={template === null}
                  onPick={() => {
                    setTemplate(null);
                    setLook('slate');
                  }}
                />
                {templates.map((each) => (
                  <TemplateTile
                    key={each.key}
                    name={each.name}
                    about={each.about}
                    lists={each.lists}
                    look={each.background}
                    picked={template === each.key}
                    onPick={() => {
                      setTemplate(each.key);
                      setLook(each.background);
                    }}
                  />
                ))}
              </div>
            </div>
            <div>
              <PartLabel>Background</PartLabel>
              <BackgroundPicker value={look} onChange={setLook} />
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
            <VisibilityChoice value={visibility} onChange={setVisibility} />
            {problem && (
              <p role="alert" className="text-destructive text-sm">
                {problem}
              </p>
            )}
          </div>
          <div className="flex justify-end gap-2 border-foreground/[0.07] border-t px-5 py-3.5">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || team === null}>
              <Plus aria-hidden />
              {busy ? 'Making it…' : 'Create board'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Who a board is for. */
export function VisibilityChoice({
  value,
  onChange,
  disabled,
}: {
  value: BoardVisibility;
  onChange: (value: BoardVisibility) => void;
  disabled?: boolean;
}) {
  const group = useId();
  const choices = [
    {
      value: 'team' as const,
      Icon: Users,
      name: 'The whole team',
      about: 'Members can change it and Viewers can read it.',
    },
    {
      value: 'private' as const,
      Icon: Lock,
      name: 'Only people I add',
      about: 'Nobody else in the team can open it.',
    },
  ];
  return (
    <fieldset disabled={disabled}>
      <legend className="mb-1.5 font-medium text-muted-foreground text-xs">Who can open it</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {choices.map(({ value: choice, Icon, name, about }) => (
          <label
            key={choice}
            htmlFor={`${group}-${choice}`}
            className={cn(
              'flex cursor-pointer items-start gap-3 rounded-inner bg-foreground/[0.04] p-3 text-sm ring-1 ring-foreground/10 ring-inset transition-shadow hover:ring-foreground/30',
              value === choice && 'ring-2 ring-primary hover:ring-primary',
            )}
          >
            <AppRadio
              id={`${group}-${choice}`}
              name={group}
              value={choice}
              checked={value === choice}
              onChange={() => onChange(choice)}
              className="mt-0.5"
            />
            <span>
              <span className="flex items-center gap-1.5 font-medium">
                <Icon className="size-3.5 text-muted-foreground" aria-hidden />
                {name}
              </span>
              <span className="mt-0.5 block text-muted-foreground text-xs leading-snug">
                {about}
              </span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
