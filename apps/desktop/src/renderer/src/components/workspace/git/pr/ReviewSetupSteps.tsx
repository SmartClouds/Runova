import {
  type CliDefinition,
  cliLaunchOptions,
  EFFORT_LABELS,
  type EffortLevel,
  type Project,
} from '@runova/core';
import { useState } from 'react';
import { CliLogo } from '@/components/cliLogos';
import { Check, Spinner, Undo } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useAgentChoices } from '@/components/workspace/useAgentChoices';
import { cn } from '@/lib/utils';
import { projectCliId } from '@/lib/workspace/launch';
import { type PrReviewMode, usePrReviewSetupStore } from '@/stores/prReviewSetupStore';

/**
 * The steps every "Review with AI" walks through before it runs: the CLI, its model, the effort
 * and the prompt. The dialogs around them add their own last step (where it runs, or just Start).
 */

export type SetupStep = 'cli' | 'model' | 'effort' | 'prompt';

const STEP_LABEL: Record<string, string> = {
  cli: 'CLI',
  model: 'Model',
  effort: 'Effort',
  prompt: 'Prompt',
  run: 'Run',
};

export function OptionCard({
  checked,
  disabled,
  onSelect,
  children,
}: {
  checked: boolean;
  disabled?: boolean;
  onSelect: () => void;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        'flex w-full items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors',
        checked ? 'border-primary/60 bg-primary/10' : 'border-border bg-card/60 hover:bg-card',
        disabled && 'cursor-not-allowed opacity-50 hover:bg-card/60',
      )}
    >
      {children}
      {checked ? <Check className="ml-auto mt-0.5 h-4 w-4 shrink-0 text-primary" /> : null}
    </button>
  );
}

export function OptionText({
  title,
  detail,
}: {
  title: string;
  detail?: string;
}): React.JSX.Element {
  return (
    <span className="flex min-w-0 flex-col">
      <span className="text-sm font-medium text-foreground">{title}</span>
      {detail ? <span className="text-xs text-muted-foreground">{detail}</span> : null}
    </span>
  );
}

export interface ReviewSetup<Step extends string> {
  choices: ReturnType<typeof useAgentChoices>;
  step: Step | SetupStep;
  setStep: (step: Step | SetupStep) => void;
  steps: (Step | SetupStep)[];
  stepIndex: number;
  next: () => void;
  back: () => void;
  canContinue: boolean;
  cli: CliDefinition | null;
  options: ReturnType<typeof cliLaunchOptions> | null;
  chosenModel: string | undefined;
  chosenEffort: EffortLevel | undefined;
  modelLabel: string | undefined;
  effortLabel: string | undefined;
  customModel: string;
  effortFits: (level: EffortLevel) => boolean;
  pickCli: (id: string) => void;
  pickModel: (model: string | undefined) => void;
  pickEffort: (effort: EffortLevel | undefined) => void;
  instructions: string;
  defaultInstructions: string;
  promptEdited: boolean;
  editPrompt: (text: string | null) => void;
  /** The picks as the review should run with them, remembered for next time. */
  remember: (mode?: PrReviewMode) => void;
  /** The last mode the user ran a review in. */
  rememberedMode: PrReviewMode;
}

/**
 * The state behind the setup steps, starting from the last review's picks. `finalSteps` are the
 * dialog's own steps after the prompt.
 */
export function useReviewSetup<Step extends string = never>(
  project: Project,
  defaultInstructions: string,
  finalSteps: Step[] = [],
): ReviewSetup<Step> {
  const choices = useAgentChoices(project);
  // The last review's picks, read once: the dialog starts from them and the user steps through.
  const [remembered] = useState(() => usePrReviewSetupStore.getState());
  const [step, setStep] = useState<Step | SetupStep>('cli');
  const [cliId, setCliId] = useState<string | null>(
    () => remembered.cliId ?? projectCliId(project),
  );
  const [model, setModel] = useState<string | undefined>(remembered.model);
  const [effort, setEffort] = useState<EffortLevel | undefined>(remembered.effort);
  // Until the user types, the prompt follows the pull request; after that it belongs to them.
  const [edited, setEdited] = useState<string | null>(null);
  const instructions = edited ?? defaultInstructions;

  // Only an installed CLI can run the review. One that was picked last time but is gone now falls
  // back to the first installed one, without the model and effort that were meant for the other.
  const chosen =
    choices.installed.find((choice) => choice.cli.id === cliId) ?? choices.installed[0] ?? null;
  const cli = chosen?.cli ?? null;
  const samePick = cli?.id === cliId;
  const options = cli ? cliLaunchOptions(cli.id) : null;
  const chosenModel = samePick && options?.modelFlag ? model : undefined;
  const knownModel = options?.models.find((m) => m.value === chosenModel);
  const effortFits = (level: EffortLevel): boolean =>
    !!options?.efforts.includes(level) && (!knownModel || !!knownModel.efforts?.includes(level));
  const chosenEffort = samePick && effort && effortFits(effort) ? effort : undefined;

  const showModel = Boolean(options?.modelFlag);
  const showEffort =
    Boolean(options?.efforts.length) && (!knownModel || Boolean(knownModel.efforts?.length));
  const steps: (Step | SetupStep)[] = [
    'cli',
    ...(showModel ? (['model'] as const) : []),
    ...(showEffort ? (['effort'] as const) : []),
    'prompt',
    ...finalSteps,
  ];
  const stepIndex = Math.max(0, steps.indexOf(step));

  return {
    choices,
    step,
    setStep,
    steps,
    stepIndex,
    next: () => setStep(steps[stepIndex + 1] ?? steps[steps.length - 1]),
    back: () => setStep(steps[stepIndex - 1] ?? 'cli'),
    canContinue: step === 'cli' ? cli !== null : step === 'prompt' ? !!instructions.trim() : true,
    cli,
    options,
    chosenModel,
    chosenEffort,
    modelLabel: chosenModel
      ? (options?.models.find((m) => m.value === chosenModel)?.label ?? chosenModel)
      : undefined,
    effortLabel: chosenEffort ? EFFORT_LABELS[chosenEffort] : undefined,
    customModel: chosenModel && !knownModel ? chosenModel : '',
    effortFits,
    pickCli: (next) => {
      if (next === cli?.id) return;
      setCliId(next);
      // Models and efforts belong to one CLI, so a pick for the last one does not carry over.
      setModel(undefined);
      setEffort(undefined);
    },
    pickModel: (next) => {
      setCliId(cli?.id ?? null);
      setModel(next);
    },
    pickEffort: (next) => {
      setCliId(cli?.id ?? null);
      setEffort(next);
    },
    instructions,
    defaultInstructions,
    promptEdited: edited !== null && edited !== defaultInstructions,
    editPrompt: setEdited,
    remember: (mode) =>
      usePrReviewSetupStore.getState().remember({
        cliId: cli?.id ?? null,
        model: chosenModel,
        effort: chosenEffort,
        mode: mode ?? remembered.mode,
      }),
    rememberedMode: remembered.mode,
  };
}

/** The bar of steps along the top of a review dialog. */
export function ReviewStepper({
  steps,
  stepIndex,
  done,
}: {
  steps: string[];
  stepIndex: number;
  /** Every step is behind the user (the review is running or ready). */
  done: boolean;
}): React.JSX.Element {
  return (
    <ol className="flex items-center gap-1.5" aria-label="Review steps">
      {steps.map((entry, index) => (
        <li
          key={entry}
          className="flex flex-1 flex-col gap-1"
          aria-current={!done && index === stepIndex ? 'step' : undefined}
        >
          <span
            className={cn(
              'h-1 rounded-full transition-colors',
              done || index <= stepIndex ? 'bg-primary' : 'bg-border',
            )}
          />
          <span
            className={cn(
              'text-[11px]',
              !done && index === stepIndex
                ? 'font-medium text-foreground'
                : 'text-muted-foreground',
            )}
          >
            {STEP_LABEL[entry] ?? entry}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** What one of the shared steps shows. Renders nothing for a dialog's own steps. */
export function ReviewSetupStep<Step extends string>({
  setup,
  cliDetail,
  promptHint,
}: {
  setup: ReviewSetup<Step>;
  /** The line under each CLI's name. */
  cliDetail: (cli: CliDefinition) => string;
  /** The note under the prompt, saying how the diff reaches the CLI. */
  promptHint: React.ReactNode;
}): React.JSX.Element | null {
  const { step, cli, options, choices } = setup;

  if (step === 'cli') {
    if (choices.loading && choices.installed.length === 0) {
      return (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
          Looking for installed CLIs…
        </p>
      );
    }
    if (choices.installed.length === 0) {
      return (
        <p className="text-sm text-warning">
          No agent CLI is installed. Install one from the AI CLIs tab in Dev Tools.
        </p>
      );
    }
    return (
      <div role="radiogroup" aria-label="CLI" className="grid gap-1.5 sm:grid-cols-2">
        {choices.installed.map((choice) => (
          <OptionCard
            key={choice.cli.id}
            checked={cli?.id === choice.cli.id}
            onSelect={() => setup.pickCli(choice.cli.id)}
          >
            <CliLogo cliId={choice.cli.id} className="mt-0.5 h-4 w-4 shrink-0" />
            <OptionText title={choice.cli.name} detail={cliDetail(choice.cli)} />
          </OptionCard>
        ))}
      </div>
    );
  }

  if (step === 'model' && options) {
    return (
      <>
        <div role="radiogroup" aria-label="Model" className="grid gap-1.5 sm:grid-cols-2">
          <OptionCard checked={!setup.chosenModel} onSelect={() => setup.pickModel(undefined)}>
            <OptionText
              title="CLI default"
              detail={`Whatever ${cli?.name ?? 'the CLI'} uses when no model is given`}
            />
          </OptionCard>
          {options.models.map((option) => (
            <OptionCard
              key={option.value}
              checked={setup.chosenModel === option.value}
              onSelect={() => setup.pickModel(option.value)}
            >
              <OptionText title={option.label} detail={option.value} />
            </OptionCard>
          ))}
        </div>
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">
            {options.models.length > 0 ? 'Or type another model' : 'Type a model name'}
          </p>
          <Input
            aria-label="Another model"
            value={setup.customModel}
            placeholder={options.modelPlaceholder ?? 'Model name'}
            spellCheck={false}
            onChange={(event) => setup.pickModel(event.target.value.trim() || undefined)}
          />
        </div>
      </>
    );
  }

  if (step === 'effort' && options) {
    return (
      <div role="radiogroup" aria-label="Effort" className="grid gap-1.5 sm:grid-cols-2">
        <OptionCard checked={!setup.chosenEffort} onSelect={() => setup.pickEffort(undefined)}>
          <OptionText
            title="Not set"
            detail={`${setup.modelLabel ?? cli?.name ?? 'The CLI'} decides`}
          />
        </OptionCard>
        {options.efforts.map((level) => (
          <OptionCard
            key={level}
            checked={setup.chosenEffort === level}
            disabled={!setup.effortFits(level)}
            onSelect={() => setup.pickEffort(level)}
          >
            <OptionText
              title={EFFORT_LABELS[level]}
              detail={setup.effortFits(level) ? undefined : `${setup.modelLabel} can't use it`}
            />
          </OptionCard>
        ))}
      </div>
    );
  }

  if (step === 'prompt') {
    return (
      <>
        <Textarea
          value={setup.instructions}
          onChange={(event) => setup.editPrompt(event.target.value)}
          spellCheck={false}
          aria-label="Review prompt"
          className="min-h-[16rem] resize-y p-3 font-mono text-[12px] leading-relaxed"
        />
        <div className="flex items-start justify-between gap-3">
          <p className="text-xs text-muted-foreground">{promptHint}</p>
          {setup.promptEdited ? (
            <Button
              variant="ghost"
              size="sm"
              className="shrink-0"
              onClick={() => setup.editPrompt(null)}
            >
              <Undo className="h-3.5 w-3.5" /> Reset
            </Button>
          ) : null}
        </div>
      </>
    );
  }

  return null;
}
