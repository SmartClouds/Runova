import { type OrchestratorOptions, PARALLEL_LIMIT } from '@runova/core';
import { useId, useState } from 'react';
import { ChevronRight } from '@/components/icons';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';

/** How a team works: side by side or not, test first, what the user signs off, and the limits. */

export function OptionRow({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: React.ReactNode;
  /** Given the id of the label, for a control that can not be wrapped in it. */
  children: (labelId: string) => React.ReactNode;
}): React.JSX.Element {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-4 py-1.5">
      <div className="min-w-0">
        <div id={id} className="text-[12.5px] font-medium">
          {label}
        </div>
        {hint ? <div className="text-[11px] leading-snug text-muted-foreground">{hint}</div> : null}
      </div>
      <div className="shrink-0">{children(id)}</div>
    </div>
  );
}

export function SwitchRow({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint?: React.ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}): React.JSX.Element {
  return (
    <OptionRow label={label} hint={hint}>
      {(labelId) => (
        <Switch
          aria-labelledby={labelId}
          checked={checked}
          disabled={disabled}
          onCheckedChange={onChange}
        />
      )}
    </OptionRow>
  );
}

/** A number that is only passed on once it is a whole one in range, and shown again if not. */
function NumberField({
  labelId,
  value,
  min,
  max,
  step = 1,
  placeholder,
  className,
  onChange,
}: {
  labelId: string;
  value: number | null;
  min: number;
  max: number;
  step?: number;
  /** Set when leaving it empty means something. */
  placeholder?: string;
  className?: string;
  onChange: (value: number | null) => void;
}): React.JSX.Element {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = (text: string): void => {
    const next = Number(text);
    if (text.trim() === '') {
      if (placeholder) onChange(null);
      return;
    }
    if (Number.isInteger(next) && next >= min && next <= max) onChange(next);
  };
  return (
    <Input
      type="number"
      aria-labelledby={labelId}
      min={min}
      max={max}
      step={step}
      placeholder={placeholder}
      value={draft ?? value ?? ''}
      onChange={(event) => {
        setDraft(event.target.value);
        commit(event.target.value);
      }}
      onBlur={() => setDraft(null)}
      className={cn('h-8 w-20', className)}
    />
  );
}

export function RunOptionsFields({
  options,
  onChange,
  live = false,
  blocker = null,
}: {
  options: OrchestratorOptions;
  onChange: (patch: Partial<OrchestratorOptions>) => void;
  /** The run has started, so what only counts at the start is left out. */
  live?: boolean;
  /** Why tasks can not run side by side in this project. */
  blocker?: string | null;
}): React.JSX.Element {
  const [more, setMore] = useState(false);
  const parallel = options.headDecidesParallel && !blocker;
  return (
    <div>
      <SwitchRow
        label="Let the head decide what runs in parallel"
        hint={
          blocker ??
          (parallel
            ? 'Only tasks that do not touch the same files, each in a folder of its own.'
            : 'Off: one task at a time, whatever the head says.')
        }
        checked={parallel}
        disabled={blocker !== null}
        onChange={(headDecidesParallel) => onChange({ headDecidesParallel })}
      />
      {parallel ? (
        <OptionRow label="At most at the same time">
          {(labelId) => (
            <NumberField
              labelId={labelId}
              value={options.maxParallel}
              min={1}
              max={PARALLEL_LIMIT}
              onChange={(value) => value && onChange({ maxParallel: value })}
            />
          )}
        </OptionRow>
      ) : null}
      {live ? null : (
        <SwitchRow
          label="Show me the plan first"
          hint="No agent starts before you approve who does what."
          checked={options.approvePlan}
          onChange={(approvePlan) => onChange({ approvePlan })}
        />
      )}
      <SwitchRow
        label="Tests first"
        hint="Each task starts with tests that fail. The code comes after."
        checked={options.testFirst}
        onChange={(testFirst) => onChange({ testFirst })}
      />
      <SwitchRow
        label="Land by itself"
        hint="Puts the finished work on your branch once all tests pass."
        checked={options.autoLand}
        onChange={(autoLand) => onChange({ autoLand })}
      />
      <button
        type="button"
        aria-expanded={more}
        onClick={() => setMore(!more)}
        className="mt-1 flex cursor-pointer items-center gap-1.5 rounded py-1 text-[11.5px] font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
      >
        <ChevronRight
          aria-hidden
          className={cn('h-2.5 w-2.5 transition-transform', more && 'rotate-90')}
        />
        Limits
      </button>
      {more ? (
        <div>
          <OptionRow label="Token limit" hint="The team pauses when it has used this many.">
            {(labelId) => (
              <NumberField
                labelId={labelId}
                value={options.tokenLimit}
                min={10_000}
                max={10_000_000_000}
                step={100_000}
                placeholder="No limit"
                className="w-32"
                onChange={(tokenLimit) => onChange({ tokenLimit })}
              />
            )}
          </OptionRow>
          <OptionRow label="Reviews per task" hint="After this many, the head steps in.">
            {(labelId) => (
              <NumberField
                labelId={labelId}
                value={options.maxReviewRounds}
                min={1}
                max={10}
                onChange={(value) => value && onChange({ maxReviewRounds: value })}
              />
            )}
          </OptionRow>
          <OptionRow label="Sessions per task">
            {(labelId) => (
              <NumberField
                labelId={labelId}
                value={options.maxSessionsPerTask}
                min={1}
                max={20}
                onChange={(value) => value && onChange({ maxSessionsPerTask: value })}
              />
            )}
          </OptionRow>
          <SwitchRow
            label="Close finished terminals"
            checked={options.closeFinishedTabs}
            onChange={(closeFinishedTabs) => onChange({ closeFinishedTabs })}
          />
        </div>
      ) : null}
    </div>
  );
}
