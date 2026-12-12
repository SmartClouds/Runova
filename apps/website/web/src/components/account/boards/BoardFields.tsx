import { Eye, EyeOff, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  BOARD_LIMITS,
  type BoardField,
  type BoardFieldType,
  FIELD_TYPES,
  inOrder,
} from '@/lib/account/boards';
import { AppCheckbox, AppInput, AppSelect } from '../fields';
import { useConfirm } from './Confirm';
import { useBoard } from './context';
import { IconButton, PartLabel } from './parts';

interface DraftOption {
  key: string;
  id?: string;
  name: string;
  color?: string | null;
}

let lastKey = 0;
const blank = (): DraftOption => {
  lastKey += 1;
  return { key: `new-${lastKey}`, name: '' };
};

function FieldEditor({ field, onDone }: { field: BoardField | null; onDone: () => void }) {
  const { store } = useBoard();
  const ids = { name: useId(), type: useId(), onCard: useId() };
  const [name, setName] = useState(field?.name ?? '');
  const [type, setType] = useState<BoardFieldType>(field?.type ?? 'text');
  const [onCard, setOnCard] = useState(field?.onCard ?? true);
  const [options, setOptions] = useState<DraftOption[]>(() =>
    field && field.options.length > 0
      ? field.options.map((option) => ({ ...option, key: option.id }))
      : [blank(), blank()],
  );
  const named = options.flatMap(({ id, name: text, color }) =>
    text.trim() ? [{ ...(id && { id }), name: text.trim(), color: color ?? null }] : [],
  );
  const ready = name.trim() !== '' && (type !== 'select' || named.length > 0);
  const save = async () => {
    const body = { name: name.trim(), onCard, ...(type === 'select' && { options: named }) };
    if (field) {
      void store.patchField(field.id, body);
      onDone();
      return;
    }
    const answer = await store.addField({ ...body, type });
    if (answer.ok) onDone();
  };
  return (
    <form
      className="space-y-4 rounded-inner bg-foreground/[0.04] p-3 ring-1 ring-foreground/10 ring-inset"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) void save();
      }}
    >
      <div>
        <PartLabel htmlFor={ids.name}>Name</PartLabel>
        <AppInput
          id={ids.name}
          placeholder="Priority"
          value={name}
          maxLength={BOARD_LIMITS.fieldName}
          autoFocus
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      {!field && (
        <div>
          <PartLabel htmlFor={ids.type}>Kind</PartLabel>
          <AppSelect
            id={ids.type}
            value={type}
            onChange={(event) => setType(event.target.value as BoardFieldType)}
          >
            {FIELD_TYPES.map((each) => (
              <option key={each.type} value={each.type}>
                {each.label}
              </option>
            ))}
          </AppSelect>
        </div>
      )}
      {type === 'select' && (
        <div>
          <PartLabel>Choices</PartLabel>
          <ul className="space-y-1.5">
            {options.map((option, index) => (
              <li key={option.key} className="flex gap-1">
                <AppInput
                  aria-label={`Choice ${index + 1}`}
                  value={option.name}
                  maxLength={BOARD_LIMITS.fieldName}
                  onChange={(event) =>
                    setOptions(
                      options.map((each) =>
                        each.key === option.key ? { ...each, name: event.target.value } : each,
                      ),
                    )
                  }
                />
                <IconButton
                  label={`Remove choice ${index + 1}`}
                  disabled={options.length === 1}
                  onClick={() => setOptions(options.filter((each) => each.key !== option.key))}
                >
                  <X />
                </IconButton>
              </li>
            ))}
          </ul>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="mt-1.5"
            disabled={options.length >= 50}
            onClick={() => setOptions([...options, blank()])}
          >
            <Plus aria-hidden />
            Add a choice
          </Button>
          {field && (
            <p className="text-muted-foreground text-xs">
              A card that has a choice you remove loses it.
            </p>
          )}
        </div>
      )}
      <label htmlFor={ids.onCard} className="flex cursor-pointer items-center gap-2.5 text-sm">
        <AppCheckbox
          id={ids.onCard}
          checked={onCard}
          onChange={(event) => setOnCard(event.target.checked)}
        />
        Show it on the front of cards
      </label>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={!ready}>
          {field ? 'Save' : 'Add the field'}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** The fields every card on this board has, such as a priority or an estimate. */
export function BoardFields({ writable }: { writable: boolean }) {
  const { content, store } = useBoard();
  const { ask, dialog } = useConfirm();
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const fields = inOrder(content.fields);
  const remove = async (field: BoardField) => {
    const yes = await ask({
      title: `Delete the field "${field.name}"?`,
      text: 'What cards have in it goes too. This can not be undone.',
      confirm: 'Delete it',
      danger: true,
    });
    if (yes) void store.deleteField(field.id);
  };
  return (
    <div className="space-y-3">
      <p className="text-muted-foreground text-sm">
        Your own fields on every card of this board: a priority, an estimate, a client.
      </p>
      <ul className="space-y-1.5">
        {fields.map((field) =>
          editing === field.id ? (
            <li key={field.id}>
              <FieldEditor field={field} onDone={() => setEditing(null)} />
            </li>
          ) : (
            <li
              key={field.id}
              className="flex items-center gap-1 rounded-inner bg-foreground/[0.04] py-1.5 pr-1.5 pl-3"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium text-sm">{field.name}</p>
                <p className="truncate text-muted-foreground text-xs">
                  {FIELD_TYPES.find((each) => each.type === field.type)?.label}
                  {field.type === 'select' &&
                    `: ${field.options.map((option) => option.name).join(', ')}`}
                </p>
              </div>
              {writable && (
                <>
                  <IconButton
                    label={
                      field.onCard
                        ? `Hide ${field.name} on the front`
                        : `Show ${field.name} on the front`
                    }
                    aria-pressed={field.onCard}
                    onClick={() => void store.patchField(field.id, { onCard: !field.onCard })}
                  >
                    {field.onCard ? <Eye /> : <EyeOff className="text-muted-foreground" />}
                  </IconButton>
                  <IconButton label={`Change ${field.name}`} onClick={() => setEditing(field.id)}>
                    <Pencil />
                  </IconButton>
                  <IconButton label={`Delete ${field.name}`} onClick={() => void remove(field)}>
                    <Trash2 />
                  </IconButton>
                </>
              )}
            </li>
          ),
        )}
      </ul>
      {fields.length === 0 && !writable && (
        <p className="text-muted-foreground text-sm">This board has none.</p>
      )}
      {writable &&
        (editing === 'new' ? (
          <FieldEditor field={null} onDone={() => setEditing(null)} />
        ) : (
          <Button size="sm" variant="outline" onClick={() => setEditing('new')}>
            <Plus aria-hidden />
            Add a field
          </Button>
        ))}
      {dialog}
    </div>
  );
}
