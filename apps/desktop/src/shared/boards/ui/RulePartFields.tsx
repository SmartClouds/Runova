import { AppInput, AppSelect, AppTextarea, TimeField } from '@boards-kit';
import { type ReactNode, useId, useRef } from 'react';
import { WEEKDAYS } from '../calendar';
import { minutesOf, timeOfDay } from '../due';
import { BOARD_LIMITS, type BoardContent, type RulePart } from '../model';
import { inOrder } from '../order';
import { labelColor } from '../palette';
import {
  DUE_CONDITIONS,
  fieldOf,
  type PartSpec,
  PLACEHOLDERS,
  type RuleRole,
  SORTS,
} from '../rules';
import { FieldValue } from './CardFields';
import { readers } from './context';
import { ColorPicker } from './ListSettings';
import { PartLabel } from './parts';

/** What an empty choice means, for each kind of part that may leave one empty. */
const ANYONE: Partial<Record<string, string>> = {
  'member-added': 'Anyone',
  'member-removed': 'Anyone',
  member: 'Anyone at all',
  'add-member': 'Whoever did it',
  'remove-member': 'Everyone',
  notify: 'Everyone on the card',
};

const UNITS = [
  { minutes: 1, label: 'minutes' },
  { minutes: 60, label: 'hours' },
  { minutes: 1440, label: 'days' },
] as const;

function Labelled({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="min-w-0">
      <PartLabel htmlFor={id}>{label}</PartLabel>
      {children(id)}
    </div>
  );
}

/** A pick among what the board has, or none of it where that means something. */
function Pick({
  label,
  value,
  rows,
  empty,
  onChange,
}: {
  label: string;
  value: number | null | undefined;
  rows: readonly { id: number; name: string }[];
  /** What no pick means. Without it there has to be one. */
  empty?: string;
  onChange: (id: number | undefined) => void;
}) {
  const gone = value && !rows.some((row) => row.id === value);
  return (
    <Labelled label={label}>
      {(id) => (
        <AppSelect
          id={id}
          value={value ?? ''}
          aria-invalid={gone || undefined}
          onChange={(event) => onChange(Number(event.target.value) || undefined)}
        >
          {(empty !== undefined || !value) && <option value="">{empty ?? 'Pick one'}</option>}
          {gone && <option value={value}>Gone, pick another</option>}
          {rows.map((row) => (
            <option key={row.id} value={row.id}>
              {row.name}
            </option>
          ))}
        </AppSelect>
      )}
    </Labelled>
  );
}

/** Around a due date: how much of which unit, and to which side. */
function Around({ minutes, onChange }: { minutes: number; onChange: (minutes: number) => void }) {
  const size = Math.abs(minutes);
  const unit =
    [...UNITS].reverse().find((each) => size > 0 && size % each.minutes === 0) ?? UNITS[2];
  const side = minutes === 0 ? 'on' : minutes < 0 ? 'before' : 'after';
  return (
    <>
      <Labelled label="When exactly">
        {(id) => (
          <AppSelect
            id={id}
            value={side}
            onChange={(event) => {
              const to = event.target.value;
              onChange(to === 'on' ? 0 : (size || 1440) * (to === 'before' ? -1 : 1));
            }}
          >
            <option value="before">Before it is due</option>
            <option value="on">When it is due</option>
            <option value="after">After it was due</option>
          </AppSelect>
        )}
      </Labelled>
      {side !== 'on' && (
        <div className="grid grid-cols-2 gap-2">
          <Labelled label="How long">
            {(id) => (
              <AppInput
                id={id}
                type="number"
                min={1}
                max={365}
                value={size / unit.minutes}
                onChange={(event) =>
                  onChange(
                    Math.max(1, Math.trunc(Number(event.target.value)) || 1) *
                      unit.minutes *
                      Math.sign(minutes),
                  )
                }
              />
            )}
          </Labelled>
          <Labelled label="Unit">
            {(id) => (
              <AppSelect
                id={id}
                value={unit.minutes}
                onChange={(event) =>
                  onChange((size / unit.minutes) * Number(event.target.value) * Math.sign(minutes))
                }
              >
                {UNITS.map((each) => (
                  <option key={each.minutes} value={each.minutes}>
                    {each.label}
                  </option>
                ))}
              </AppSelect>
            )}
          </Labelled>
        </div>
      )}
    </>
  );
}

function RuleText({
  part,
  spec,
  fill,
  onChange,
}: {
  part: RulePart;
  spec: PartSpec;
  /** Whether names and dates can be put in it, which is so for what a rule writes. */
  fill: boolean;
  onChange: (text: string | undefined) => void;
}) {
  const id = useId();
  const field = useRef<HTMLTextAreaElement & HTMLInputElement>(null);
  const long = spec.type === 'comment' || spec.type === 'notify';
  const label = { 'create-card': 'Title', 'add-checklist': 'Its name' }[spec.type] ?? 'Text';
  const value = part.text ?? '';
  const insert = (name: string) => {
    const at = field.current?.selectionStart ?? value.length;
    onChange(value.slice(0, at) + name + value.slice(at));
    requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.setSelectionRange(at + name.length, at + name.length);
    });
  };
  const props = {
    id,
    ref: field,
    value,
    placeholder:
      fieldOf(spec, 'text') === 'optional' && spec.type !== 'create-card' ? 'Any' : undefined,
    onChange: (event: { target: { value: string } }) => onChange(event.target.value || undefined),
  };
  return (
    <div className="min-w-0 sm:col-span-2">
      <PartLabel htmlFor={id}>{label}</PartLabel>
      {long ? (
        <AppTextarea {...props} maxLength={BOARD_LIMITS.ruleText} className="min-h-16" />
      ) : (
        <AppInput {...props} maxLength={BOARD_LIMITS.checklistName} autoComplete="off" />
      )}
      {fill && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1 text-muted-foreground text-xs">
          <span className="mr-0.5">Fill in</span>
          {PLACEHOLDERS.map(({ name, label: text }) => (
            <button
              key={name}
              type="button"
              onClick={() => insert(name)}
              className="rounded-full bg-foreground/[0.07] px-2 py-0.5 font-medium transition-colors hover:bg-foreground/[0.14] hover:text-foreground"
            >
              {text}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** The fields of one part of a rule, whichever it has. */
export function RulePartFields({
  kind,
  spec,
  part,
  content,
  onChange,
}: {
  kind: RuleRole;
  spec: PartSpec;
  part: RulePart;
  content: BoardContent;
  onChange: (part: RulePart) => void;
}) {
  const has = (name: string) => fieldOf(spec, name) !== 'no';
  const free = (name: string) => fieldOf(spec, name) === 'optional';
  const set = (change: Partial<RulePart>) => {
    const next: RulePart = { ...part, ...change };
    // What is empty is left out, as the server has it.
    for (const key of Object.keys(next) as (keyof RulePart)[])
      if (next[key] === undefined || next[key] === null) delete next[key];
    onChange(next);
  };
  const lists = inOrder(content.lists);
  const labels = inOrder(content.labels).map((label) => ({
    id: label.id,
    name: label.name || `${labelColor(label.color).label}, no name`,
  }));
  const people = readers(content).map((person) => ({
    id: person.userId,
    name: person.displayName,
  }));
  const field = content.fields.find((each) => each.id === part.fieldId);
  const time = has('minutes') && spec.type !== 'due';
  const fields: ReactNode[] = [];

  if (has('unit'))
    fields.push(
      <Labelled key="unit" label="How often">
        {(id) => (
          <AppSelect
            id={id}
            value={part.unit ?? 'week'}
            onChange={(event) => {
              const unit = event.target.value as NonNullable<RulePart['unit']>;
              set({
                unit,
                day: unit === 'week' || unit === 'month' ? 1 : undefined,
                every: unit === 'weekday' ? undefined : part.every,
              });
            }}
          >
            <option value="day">By the day</option>
            <option value="weekday">Every weekday</option>
            <option value="week">By the week</option>
            <option value="month">By the month</option>
          </AppSelect>
        )}
      </Labelled>,
    );
  if (has('every') && part.unit !== 'weekday')
    fields.push(
      <Labelled key="every" label={`Every how many ${part.unit ?? 'week'}s`}>
        {(id) => (
          <AppInput
            id={id}
            type="number"
            min={1}
            max={99}
            value={part.every ?? 1}
            onChange={(event) => {
              const every = Math.min(99, Math.max(1, Math.trunc(Number(event.target.value)) || 1));
              set({ every: every === 1 ? undefined : every });
            }}
          />
        )}
      </Labelled>,
    );
  if (has('day') && part.unit === 'week')
    fields.push(
      <Labelled key="day" label="On">
        {(id) => (
          <AppSelect
            id={id}
            value={part.day ?? 1}
            onChange={(event) => set({ day: Number(event.target.value) })}
          >
            {[1, 2, 3, 4, 5, 6, 0].map((day) => (
              <option key={day} value={day}>
                {WEEKDAYS[day]}
              </option>
            ))}
          </AppSelect>
        )}
      </Labelled>,
    );
  if (has('day') && part.unit === 'month')
    fields.push(
      <Labelled key="day" label="On day">
        {(id) => (
          <AppInput
            id={id}
            type="number"
            min={1}
            max={31}
            value={part.day ?? 1}
            onChange={(event) =>
              set({ day: Math.min(31, Math.max(1, Math.trunc(Number(event.target.value)) || 1)) })
            }
          />
        )}
      </Labelled>,
    );
  if (has('days'))
    fields.push(
      <Labelled key="days" label={spec.type === 'idle' ? 'For how many days' : 'Days from then'}>
        {(id) => (
          <AppInput
            id={id}
            type="number"
            min={0}
            max={3650}
            value={part.days ?? ''}
            onChange={(event) =>
              set({
                days:
                  event.target.value === ''
                    ? undefined
                    : Math.min(3650, Math.max(0, Math.trunc(Number(event.target.value)) || 0)),
              })
            }
          />
        )}
      </Labelled>,
    );
  if (time)
    fields.push(
      <Labelled key="time" label={`At, in ${(part.timeZone ?? 'UTC').replaceAll('_', ' ')}`}>
        {(id) => (
          <TimeField
            id={id}
            value={timeOfDay(part.minutes ?? 0)}
            onChange={(value) => set({ minutes: minutesOf(value) ?? part.minutes })}
          />
        )}
      </Labelled>,
    );
  if (spec.type === 'due' && has('minutes'))
    fields.push(
      <Around
        key="around"
        minutes={part.minutes ?? 0}
        onChange={(minutes) => set({ minutes: Math.max(-525_600, Math.min(525_600, minutes)) })}
      />,
    );
  if (has('fromListId'))
    fields.push(
      <Pick
        key="from"
        label="From list"
        value={part.fromListId}
        rows={lists}
        empty="Any list"
        onChange={(fromListId) => set({ fromListId })}
      />,
    );
  if (has('listId'))
    fields.push(
      <Pick
        key="list"
        label={has('fromListId') ? 'To list' : 'List'}
        value={part.listId}
        rows={lists}
        empty={free('listId') ? 'Any list' : undefined}
        onChange={(listId) => set({ listId })}
      />,
    );
  if (has('labelId'))
    fields.push(
      <Pick
        key="label"
        label="Label"
        value={part.labelId}
        rows={labels}
        empty={free('labelId') ? (kind === 'action' ? 'All of them' : 'Any label') : undefined}
        onChange={(labelId) => set({ labelId })}
      />,
    );
  if (has('userId'))
    fields.push(
      <Pick
        key="person"
        label="Person"
        value={part.userId}
        rows={people}
        empty={ANYONE[spec.type] ?? 'Anyone'}
        onChange={(userId) => set({ userId })}
      />,
    );
  if (has('fieldId')) {
    fields.push(
      <Pick
        key="field"
        label="Field"
        value={part.fieldId}
        rows={inOrder(content.fields)}
        // Its value belongs to the field that was picked before.
        onChange={(fieldId) => set({ fieldId, value: undefined })}
      />,
    );
    if (field)
      fields.push(
        <div key="value" className="min-w-0 self-end">
          <FieldValue
            key={field.id}
            field={field}
            value={part.value ?? ''}
            label={kind === 'action' ? 'Set it to' : 'Is'}
            empty={{ trigger: 'Anything', condition: 'Filled in at all', action: 'Nothing' }[kind]}
            onChange={(value) => set({ value: value ?? undefined })}
          />
        </div>,
      );
  } else if (spec.type === 'due' && has('value'))
    fields.push(
      <Labelled key="due" label="Due">
        {(id) => (
          <AppSelect
            id={id}
            value={part.value ?? ''}
            onChange={(event) => set({ value: event.target.value })}
          >
            {DUE_CONDITIONS.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </AppSelect>
        )}
      </Labelled>,
    );
  else if (spec.type === 'sort-list')
    fields.push(
      <Labelled key="sort" label="By">
        {(id) => (
          <AppSelect
            id={id}
            value={part.value ?? ''}
            onChange={(event) => set({ value: event.target.value })}
          >
            {SORTS.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </AppSelect>
        )}
      </Labelled>,
    );
  if (has('place'))
    fields.push(
      <Labelled key="place" label="Place">
        {(id) => (
          <AppSelect
            id={id}
            value={part.place ?? 'bottom'}
            onChange={(event) => set({ place: event.target.value === 'top' ? 'top' : undefined })}
          >
            <option value="top">At the top</option>
            <option value="bottom">At the bottom</option>
          </AppSelect>
        )}
      </Labelled>,
    );
  if (has('cardId')) {
    const templates = content.cards
      .filter((card) => card.isTemplate)
      .map((card) => ({ id: card.id, name: card.title }));
    if (templates.length > 0 || part.cardId)
      fields.push(
        <Pick
          key="template"
          label="Copy a template"
          value={part.cardId}
          rows={templates}
          empty="No, an empty card"
          onChange={(cardId) => set({ cardId })}
        />,
      );
  }
  if (has('text'))
    fields.push(
      <RuleText
        key="text"
        part={part}
        spec={spec}
        fill={kind === 'action'}
        onChange={(text) => set({ text })}
      />,
    );
  if (has('items'))
    fields.push(
      <div key="items" className="sm:col-span-2">
        <Labelled label="Its items, one on each line">
          {(id) => (
            <AppTextarea
              id={id}
              value={(part.items ?? []).join('\n')}
              onChange={(event) =>
                set({
                  items: event.target.value
                    ? event.target.value.split(/\r?\n/).slice(0, BOARD_LIMITS.ruleItems)
                    : undefined,
                })
              }
            />
          )}
        </Labelled>
      </div>,
    );
  if (has('color'))
    fields.push(
      <div key="color" className="sm:col-span-2">
        <PartLabel>Color</PartLabel>
        <ColorPicker
          value={part.color ?? null}
          onChange={(color) => set({ color: color ?? undefined })}
        />
      </div>,
    );
  if (fields.length === 0) return null;
  return <div className="grid gap-3 sm:grid-cols-2">{fields}</div>;
}
