import { Ban, Check } from 'lucide-react';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { BOARD_LIMITS, type BoardList, LABEL_COLORS } from '@/lib/account/boards';
import { cn } from '@/lib/utils';
import { AppInput } from '../fields';
import { useBoardTools } from './context';
import { PartLabel } from './parts';

/** One of the ten colors, or none. */
export function ColorPicker({
  value,
  onChange,
  none = true,
  label = 'Color',
}: {
  value: string | null;
  onChange: (color: string | null) => void;
  none?: boolean;
  label?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
      {none && (
        <SimpleTooltip label="No color">
          {/* biome-ignore lint/a11y/useSemanticElements: a swatch among swatches */}
          <button
            type="button"
            role="radio"
            aria-label="No color"
            aria-checked={value === null}
            onClick={() => onChange(null)}
            className={cn(
              'grid size-8 place-items-center rounded-full text-muted-foreground ring-1 ring-foreground/15 ring-inset transition-shadow hover:ring-foreground/50',
              value === null && 'ring-2 ring-white',
            )}
          >
            <Ban className="size-4" aria-hidden />
          </button>
        </SimpleTooltip>
      )}
      {LABEL_COLORS.map((color) => (
        <SimpleTooltip key={color.name} label={color.label}>
          {/* biome-ignore lint/a11y/useSemanticElements: a swatch among swatches */}
          <button
            type="button"
            role="radio"
            aria-label={color.label}
            aria-checked={value === color.name}
            onClick={() => onChange(color.name)}
            className={cn(
              'grid size-8 place-items-center rounded-full ring-white/0 transition-shadow hover:ring-2 hover:ring-white/50',
              value === color.name && 'ring-2 ring-white hover:ring-white',
            )}
            style={{ backgroundColor: color.solid, color: color.ink }}
          >
            {value === color.name && <Check className="size-4" strokeWidth={3} aria-hidden />}
          </button>
        </SimpleTooltip>
      ))}
    </div>
  );
}

/** A list's name, color and how many cards it should hold at most. */
export function ListSettings({ list, onClose }: { list: BoardList; onClose: () => void }) {
  const { store } = useBoardTools();
  const ids = { name: useId(), limit: useId() };
  const [name, setName] = useState(list.name);
  const [color, setColor] = useState(list.color);
  const [limit, setLimit] = useState(list.wipLimit === null ? '' : String(list.wipLimit));
  const wipLimit = limit.trim() === '' ? null : Number(limit);
  const limitFits =
    wipLimit === null ||
    (Number.isInteger(wipLimit) && wipLimit >= 1 && wipLimit <= BOARD_LIMITS.wipLimit);
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-sm">
        <form
          className="space-y-4 p-5 pt-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!name.trim() || !limitFits) return;
            void store.patchList(list.id, { name: name.trim(), color, wipLimit });
            onClose();
          }}
        >
          <div className="-mr-2 flex items-center justify-between gap-3">
            <DialogTitle>List settings</DialogTitle>
            <DialogClose />
          </div>
          <div>
            <PartLabel htmlFor={ids.name}>Name</PartLabel>
            <AppInput
              id={ids.name}
              value={name}
              maxLength={BOARD_LIMITS.listName}
              onChange={(event) => setName(event.target.value)}
              autoFocus
            />
          </div>
          <div>
            <PartLabel>Color</PartLabel>
            <ColorPicker value={color} onChange={setColor} />
          </div>
          <div>
            <PartLabel htmlFor={ids.limit}>Card limit</PartLabel>
            <AppInput
              id={ids.limit}
              inputMode="numeric"
              placeholder="No limit"
              value={limit}
              aria-invalid={!limitFits || undefined}
              aria-describedby={`${ids.limit}-hint`}
              onChange={(event) => setLimit(event.target.value)}
            />
            <p id={`${ids.limit}-hint`} className="mt-1.5 text-muted-foreground text-xs">
              {limitFits
                ? 'The list is marked when it holds more. Cards can still be added.'
                : `Use a whole number from 1 to ${BOARD_LIMITS.wipLimit}, or leave it empty.`}
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name.trim() || !limitFits}>
              Save
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
