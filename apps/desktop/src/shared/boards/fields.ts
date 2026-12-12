import type { BoardField, BoardFieldType } from './model';

export const FIELD_TYPES: readonly { type: BoardFieldType; label: string }[] = [
  { type: 'text', label: 'Text' },
  { type: 'number', label: 'Number' },
  { type: 'select', label: 'Choice' },
  { type: 'date', label: 'Date' },
  { type: 'checkbox', label: 'Checkbox' },
];

const DATE = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric' });

/** A field's value as people read it, or null when it has none to show. */
export function fieldText(
  field: Pick<BoardField, 'type' | 'options'>,
  value: string,
): string | null {
  switch (field.type) {
    case 'checkbox':
      return value === 'true' ? 'Yes' : null;
    case 'select':
      return field.options.find((option) => option.id === value)?.name ?? null;
    case 'date': {
      // A day and not a moment: read as UTC it would be the day before in half the world.
      const [year = 0, month = 1, day = 1] = value.split('-').map(Number);
      const date = new Date(year, month - 1, day);
      return Number.isNaN(date.getTime()) ? null : DATE.format(date);
    }
    default:
      return value || null;
  }
}
