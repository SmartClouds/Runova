import { ArrowLeft, Pencil, Plus, Trash2 } from 'lucide-react';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { BOARD_LIMITS, type BoardLabel, inOrder, labelColor } from '@/lib/account/boards';
import { cn } from '@/lib/utils';
import { AppCheckbox, AppInput } from '../fields';
import { useBoard } from './context';
import { ColorPicker } from './ListSettings';
import { IconButton, LabelChip, PartLabel } from './parts';

/** Makes a label or changes one. Deleting asks first, since it goes off every card. */
export function LabelEditor({
  label,
  onDone,
}: {
  label: BoardLabel | null;
  /** The label that was made, if one was. */
  onDone: (made?: BoardLabel) => void;
}) {
  const { store } = useBoard();
  const id = useId();
  const [name, setName] = useState(label?.name ?? '');
  const [color, setColor] = useState(label?.color ?? 'green');
  const [sure, setSure] = useState(false);
  const save = async () => {
    if (label) {
      void store.patchLabel(label.id, { name: name.trim(), color });
      onDone();
      return;
    }
    const answer = await store.addLabel(name.trim(), color);
    if (answer.ok) onDone(answer.value);
  };
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void save();
      }}
    >
      <div className="flex items-center gap-1">
        <IconButton label="Back" className="-ml-1.5" onClick={() => onDone()}>
          <ArrowLeft />
        </IconButton>
        <p className="font-semibold text-sm">{label ? 'Change the label' : 'New label'}</p>
      </div>
      <div className="flex h-10 items-center justify-center rounded-inner bg-foreground/[0.04] px-3">
        <LabelChip label={{ name: name.trim(), color }} size="md" />
      </div>
      <div>
        <PartLabel htmlFor={id}>Name</PartLabel>
        <AppInput
          id={id}
          value={name}
          maxLength={BOARD_LIMITS.labelName}
          placeholder="Can be left empty"
          onChange={(event) => setName(event.target.value)}
          autoFocus
        />
      </div>
      <div>
        <PartLabel>Color</PartLabel>
        <ColorPicker value={color} none={false} onChange={(next) => next && setColor(next)} />
      </div>
      <div className="flex items-center gap-2 pt-1">
        <Button type="submit" size="sm">
          {label ? 'Save' : 'Make the label'}
        </Button>
        {label && (
          <Button
            type="button"
            size="sm"
            variant={sure ? 'destructive' : 'ghost'}
            className="ml-auto"
            onClick={() => {
              if (!sure) {
                setSure(true);
                return;
              }
              void store.deleteLabel(label.id);
              onDone();
            }}
          >
            <Trash2 aria-hidden />
            {sure ? 'Delete it everywhere' : 'Delete'}
          </Button>
        )}
      </div>
    </form>
  );
}

/** The board's labels. With `picked`, they are ticked on and off for a card. */
export function LabelList({
  picked,
  onPick,
}: {
  picked?: readonly number[];
  onPick?: (id: number, on: boolean) => void;
}) {
  const { content, writable } = useBoard();
  const field = useId();
  const [editing, setEditing] = useState<BoardLabel | 'new' | null>(null);
  const [text, setText] = useState('');
  if (editing !== null)
    return (
      <LabelEditor
        label={editing === 'new' ? null : editing}
        onDone={(made) => {
          setEditing(null);
          // One made from a card is wanted on that card.
          if (made) onPick?.(made.id, true);
        }}
      />
    );
  const wanted = text.trim().toLowerCase();
  const labels = inOrder(content.labels).filter((label) =>
    `${label.name} ${labelColor(label.color).label}`.toLowerCase().includes(wanted),
  );
  return (
    <div className="space-y-2">
      {content.labels.length > 7 && (
        <AppInput
          type="search"
          aria-label="Find a label"
          placeholder="Find a label"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      )}
      {content.labels.length === 0 && (
        <p className="py-2 text-muted-foreground text-sm">
          No labels yet. They mark what a card is about, such as Design or Urgent.
        </p>
      )}
      <ul
        className={cn(
          'space-y-0.5',
          onPick && 'board-scroll -mx-1 max-h-[min(18rem,40vh)] overflow-y-auto px-1',
        )}
      >
        {labels.map((label) => {
          const id = `${field}-${label.id}`;
          return (
            <li key={label.id} className="flex items-center gap-1">
              {picked && onPick ? (
                <label
                  htmlFor={id}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-inner px-1.5 py-1.5 transition-colors hover:bg-foreground/[0.06]"
                >
                  <AppCheckbox
                    id={id}
                    checked={picked.includes(label.id)}
                    onChange={(event) => onPick(label.id, event.target.checked)}
                  />
                  <LabelChip label={label} size="md" />
                </label>
              ) : (
                <span className="min-w-0 flex-1 py-1">
                  <LabelChip label={label} size="md" />
                </span>
              )}
              {writable && (
                <IconButton
                  label={`Change the label ${label.name || labelColor(label.color).label}`}
                  className="text-muted-foreground hover:text-foreground"
                  onClick={() => setEditing(label)}
                >
                  <Pencil />
                </IconButton>
              )}
            </li>
          );
        })}
      </ul>
      {writable && (
        <Button size="sm" variant="ghost" className="w-full" onClick={() => setEditing('new')}>
          <Plus aria-hidden />
          New label
        </Button>
      )}
    </div>
  );
}
