import {
  checkLadder,
  FOR_GOOD,
  LADDER_LIMITS,
  ladderSentences,
  ordinal,
  sshLadderNote,
} from '@shared/deploy/blockLadder';
import { ArrowDown, ArrowUp, Plus, Trash2 } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/**
 * The auto-block ladder in Traffic settings (T034): how long an address is blocked the first time,
 * the second time and so on, and over how many days earlier blocks count. The sentence under it
 * says what the ladder does in words, or what is wrong with it, as it is edited.
 */

export type StepUnit = 'minutes' | 'hours' | 'days' | 'forGood';

export interface LadderRow {
  id: number;
  amount: string;
  unit: StepUnit;
}

export interface LadderDraft {
  rows: LadderRow[];
  lookback: string;
}

const UNIT_MINUTES: Record<Exclude<StepUnit, 'forGood'>, number> = {
  minutes: 1,
  hours: 60,
  days: 1440,
};

const UNITS = [
  { value: 'minutes', label: 'minutes' },
  { value: 'hours', label: 'hours' },
  { value: 'days', label: 'days' },
] as const;

const LAST_UNITS = [...UNITS, { value: 'forGood', label: 'for good' }] as const;

let nextRowId = 1;

function rowOf(minutes: number): LadderRow {
  const id = nextRowId++;
  if (minutes === FOR_GOOD) return { id, amount: '', unit: 'forGood' };
  if (minutes % 1440 === 0) return { id, amount: String(minutes / 1440), unit: 'days' };
  if (minutes % 60 === 0) return { id, amount: String(minutes / 60), unit: 'hours' };
  return { id, amount: String(minutes), unit: 'minutes' };
}

/** The editor's rows for a saved ladder, each step in the largest unit it fills. */
export function ladderDraft(steps: readonly number[], lookbackDays: number): LadderDraft {
  return { rows: steps.map(rowOf), lookback: String(lookbackDays) };
}

/**
 * The minutes each row stands for. An empty length reads as NaN and a zero length as -1, so the
 * checks refuse them instead of taking 0 for "for good".
 */
export function draftSteps(draft: LadderDraft): number[] {
  return draft.rows.map((row) => {
    if (row.unit === 'forGood') return FOR_GOOD;
    if (row.amount === '') return Number.NaN;
    const minutes = Number(row.amount) * UNIT_MINUTES[row.unit];
    return minutes === 0 ? -1 : minutes;
  });
}

export function draftLookback(draft: LadderDraft): number {
  return draft.lookback === '' ? Number.NaN : Number(draft.lookback);
}

/** A new step after the last one that has a length: twice as long, in the same unit. */
function nextRow(rows: readonly LadderRow[]): LadderRow {
  const last = [...rows].reverse().find((row) => row.unit !== 'forGood' && row.amount !== '');
  if (!last || last.unit === 'forGood') return { id: nextRowId++, amount: '1', unit: 'hours' };
  return { id: nextRowId++, amount: String(Number(last.amount) * 2), unit: last.unit };
}

export function BlockLadderEditor({
  draft,
  onChange,
  disabled,
}: {
  draft: LadderDraft;
  onChange: (draft: LadderDraft) => void;
  disabled: boolean;
}): React.JSX.Element {
  const { rows } = draft;
  const steps = draftSteps(draft);
  const lookback = draftLookback(draft);
  const problems = checkLadder(steps, lookback);
  const sentences = problems.length === 0 ? ladderSentences(steps, lookback) : [];
  const sshNote = problems.length === 0 ? sshLadderNote(steps) : null;
  const full = rows.length >= LADDER_LIMITS.maxSteps;

  const setRows = (next: LadderRow[]) => onChange({ ...draft, rows: next });
  const update = (index: number, patch: Partial<LadderRow>) =>
    setRows(rows.map((row, at) => (at === index ? { ...row, ...patch } : row)));
  const move = (index: number, by: -1 | 1) => {
    const next = [...rows];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    // Only the last step can block for good; a step moved away from the end takes a length.
    setRows(
      next.map((row, at) =>
        row.unit === 'forGood' && at !== next.length - 1
          ? { ...row, amount: '30', unit: 'days' }
          : row,
      ),
    );
  };
  const add = () => {
    const added = nextRow(rows);
    const last = rows[rows.length - 1];
    setRows(last?.unit === 'forGood' ? [...rows.slice(0, -1), added, last] : [...rows, added]);
  };

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <p className="text-xs font-medium">Block for</p>
        <p className="text-[11px] text-muted-foreground">
          Each time the same address is blocked again, it takes the next step. Past the last step,
          the last one repeats. Blocks you make by hand do not count.
        </p>
      </div>
      <ol className="space-y-1.5">
        {rows.map((row, index) => {
          const n = index + 1;
          const last = index === rows.length - 1;
          return (
            <li key={row.id}>
              <fieldset aria-label={`Step ${n}`} className="flex items-center gap-2">
                <span className="w-28 shrink-0 text-xs text-muted-foreground tabular-nums">
                  {last && rows.length > 1 ? `${ordinal(n)} time and after` : `${ordinal(n)} time`}
                </span>
                {row.unit !== 'forGood' && (
                  <Input
                    aria-label={`Step ${n} length`}
                    inputMode="numeric"
                    value={row.amount}
                    disabled={disabled}
                    onChange={(event) =>
                      update(index, { amount: event.target.value.replace(/[^\d]/g, '') })
                    }
                    className="h-8 w-20 tabular-nums"
                  />
                )}
                <Combobox
                  ariaLabel={`Step ${n} unit`}
                  searchable={false}
                  options={last ? LAST_UNITS : UNITS}
                  value={row.unit}
                  disabled={disabled}
                  onChange={(unit) =>
                    update(index, {
                      unit: unit as StepUnit,
                      amount: unit === 'forGood' ? '' : row.amount || '1',
                    })
                  }
                  className={row.unit === 'forGood' ? 'h-8 w-[11.5rem]' : 'h-8 w-24'}
                />
                <span className="ml-auto flex items-center">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Move step ${n} up`}
                    disabled={disabled || index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUp />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Move step ${n} down`}
                    disabled={disabled || last}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDown />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Remove step ${n}`}
                    disabled={disabled || rows.length === 1}
                    onClick={() => setRows(rows.filter((_, at) => at !== index))}
                  >
                    <Trash2 />
                  </Button>
                </span>
              </fieldset>
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <Button size="sm" variant="soft" disabled={disabled || full} onClick={add}>
          <Plus />
          Add a step
        </Button>
        <span className="flex items-center gap-2 text-xs">
          <Label htmlFor="traffic-auto-lookback" className="text-xs font-normal">
            Count earlier blocks over
          </Label>
          <Input
            id="traffic-auto-lookback"
            aria-label="Count earlier blocks over (days)"
            aria-describedby="traffic-auto-lookback-hint"
            inputMode="numeric"
            value={draft.lookback}
            disabled={disabled}
            onChange={(event) =>
              onChange({ ...draft, lookback: event.target.value.replace(/[^\d]/g, '') })
            }
            className="h-8 w-16 tabular-nums"
          />
          <span className="text-muted-foreground">days</span>
        </span>
      </div>
      <p id="traffic-auto-lookback-hint" className="text-[11px] text-muted-foreground">
        An address that stays away that long starts again at the first step.
      </p>
      <div
        role="status"
        aria-live="polite"
        className="space-y-0.5 rounded-lg bg-foreground/[0.04] px-3 py-2 text-xs"
      >
        {problems.length > 0 ? (
          problems.map((problem) => (
            <p key={problem} className="text-destructive">
              {problem}
            </p>
          ))
        ) : (
          <>
            {sentences.map((sentence) => (
              <p key={sentence}>{sentence}</p>
            ))}
            {sshNote && <p className="text-muted-foreground">{sshNote}</p>}
          </>
        )}
      </div>
    </div>
  );
}
