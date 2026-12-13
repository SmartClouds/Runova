import { useId, useState } from 'react';
import {
  BOARD_LIMITS,
  type BoardCard,
  type BoardField,
  fieldText,
  inOrder,
} from '@/lib/account/boards';
import { AppCheckbox, AppInput, AppSelect } from '../fields';
import { useBoard } from './context';
import { PartLabel } from './parts';

/** "12,5" and "12.5" are one number. Null when it is none. */
export function numberIn(text: string): string | null {
  const plain = text.trim().replace(/\s/g, '').replace(',', '.');
  return /^-?\d+(\.\d+)?$/.test(plain) ? plain : null;
}

export function FieldValue({
  field,
  value,
  onChange,
  label: name = field.name,
  empty = 'Not set',
}: {
  field: BoardField;
  value: string;
  onChange: (value: string | null) => void;
  /** What it is called where the field's own name is already said. */
  label?: string;
  /** What it means when there is nothing in it. */
  empty?: string;
}) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const wrong = field.type === 'number' && Boolean(draft?.trim()) && numberIn(draft ?? '') === null;

  if (field.type === 'checkbox')
    return (
      <label htmlFor={id} className="flex h-9 cursor-pointer items-center gap-2.5 text-sm">
        <AppCheckbox
          id={id}
          checked={value === 'true'}
          onChange={(event) => onChange(event.target.checked ? 'true' : null)}
        />
        {name === field.name ? name : `${name} ticked`}
      </label>
    );

  const label = <PartLabel htmlFor={id}>{name}</PartLabel>;
  if (field.type === 'select')
    return (
      <div>
        {label}
        <AppSelect id={id} value={value} onChange={(event) => onChange(event.target.value || null)}>
          <option value="">{empty}</option>
          {field.options.map((option) => (
            <option key={option.id} value={option.id}>
              {option.name}
            </option>
          ))}
        </AppSelect>
      </div>
    );
  if (field.type === 'date')
    return (
      <div>
        {label}
        <AppInput
          id={id}
          type="date"
          value={value}
          onChange={(event) => onChange(event.target.value || null)}
        />
      </div>
    );

  const save = () => {
    if (draft === null || wrong) return;
    const text = field.type === 'number' ? numberIn(draft) : draft.trim() || null;
    setDraft(null);
    if (text !== (value || null)) onChange(text);
  };
  return (
    <div>
      {label}
      <AppInput
        id={id}
        inputMode={field.type === 'number' ? 'decimal' : undefined}
        value={draft ?? value}
        maxLength={BOARD_LIMITS.fieldText}
        placeholder={empty}
        aria-invalid={wrong || undefined}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={save}
        onKeyDown={(event) => {
          if (event.key === 'Enter') save();
        }}
      />
      {wrong && (
        <p role="alert" className="mt-1 text-destructive text-xs">
          This field takes a number.
        </p>
      )}
    </div>
  );
}

/** The board's own fields, as this card has them. */
export function CardFields({ card, writable }: { card: BoardCard; writable: boolean }) {
  const { content, store } = useBoard();
  const valueIn = (field: BoardField): string =>
    card.fields.find((each) => each.fieldId === field.id)?.value ?? '';
  const fields = inOrder(content.fields);
  if (writable)
    return (
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {fields.map((field) => (
          <FieldValue
            key={field.id}
            field={field}
            value={valueIn(field)}
            onChange={(value) => void store.setFieldValue(card.id, field.id, value)}
          />
        ))}
      </div>
    );
  return (
    <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
      {fields.map((field) => (
        <div key={field.id}>
          <dt className="text-muted-foreground text-xs">{field.name}</dt>
          <dd className="mt-0.5 break-words">{fieldText(field, valueIn(field)) ?? 'Not set'}</dd>
        </div>
      ))}
    </dl>
  );
}
