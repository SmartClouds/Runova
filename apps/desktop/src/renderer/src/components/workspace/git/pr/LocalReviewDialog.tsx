import {
  buildLocalReviewInstructions,
  buildWorkspaceReviewPrompt,
  cliLaunchOptions,
  EFFORT_LABELS,
  type EffortLevel,
  findGroup,
  launchDefaultParts,
  type Project,
  type PullRequestInfo,
} from '@runova/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { CliLogo } from '@/components/cliLogos';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  MessageSquare,
  Play,
  Robot,
  Spinner,
  TerminalSquare,
  Undo,
} from '@/components/icons';
import { Notice } from '@/components/pageKit';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { MULTILINE_FIELD_RADIUS, Textarea } from '@/components/ui/textarea';
import { useAgentChoices } from '@/components/workspace/useAgentChoices';
import { cn } from '@/lib/utils';
import { launchPromptTab, projectCliId } from '@/lib/workspace/launch';
import { type PrReviewMode, usePrReviewSetupStore } from '@/stores/prReviewSetupStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';

type Step = 'cli' | 'model' | 'effort' | 'prompt' | 'run';

const STEP_LABEL: Record<Step, string> = {
  cli: 'CLI',
  model: 'Model',
  effort: 'Effort',
  prompt: 'Prompt',
  run: 'Run',
};

/** A background review, once it has been started from the last step. */
type Phase =
  | { kind: 'reviewing' }
  | { kind: 'ready'; cliName: string | null }
  | { kind: 'failed'; error: string };

function OptionCard({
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

function OptionText({ title, detail }: { title: string; detail?: string }): React.JSX.Element {
  return (
    <span className="flex min-w-0 flex-col">
      <span className="text-sm font-medium text-foreground">{title}</span>
      {detail ? <span className="text-xs text-muted-foreground">{detail}</span> : null}
    </span>
  );
}

/**
 * "Review with AI", one choice per step: the CLI, its model, the effort, the prompt (which the
 * user can change), then where it runs. Here, the CLI reads the diff in the background without
 * changing files and the review comes back to edit before it is posted. In the workspace, the CLI
 * opens in a tab with the prompt typed in, waiting for Enter, and the user carries on with it.
 */
export function LocalReviewDialog({
  project,
  pr,
  open,
  onOpenChange,
  onPost,
}: {
  project: Project;
  pr: PullRequestInfo;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPost: (body: string) => Promise<boolean>;
}): React.JSX.Element {
  const navigate = useNavigate();
  const choices = useAgentChoices(project);
  // The last review's picks, read once: the dialog starts from them and the user steps through.
  const [remembered] = useState(() => usePrReviewSetupStore.getState());
  const [step, setStep] = useState<Step>('cli');
  const [cliId, setCliId] = useState<string | null>(
    () => remembered.cliId ?? projectCliId(project),
  );
  const [model, setModel] = useState<string | undefined>(remembered.model);
  const [effort, setEffort] = useState<EffortLevel | undefined>(remembered.effort);
  const [mode, setMode] = useState<PrReviewMode>(remembered.mode);
  const defaultInstructions = useMemo(() => buildLocalReviewInstructions(pr), [pr]);
  // Until the user types, the prompt follows the pull request; after that it belongs to them.
  const [edited, setEdited] = useState<string | null>(null);
  const instructions = edited ?? defaultInstructions;
  const [phase, setPhase] = useState<Phase | null>(null);
  const [review, setReview] = useState('');
  const [posting, setPosting] = useState(false);
  const requestRef = useRef<string | null>(null);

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
  const canRunHere = Boolean(cli?.promptCommand);
  const chosenMode: PrReviewMode = mode === 'here' && !canRunHere ? 'workspace' : mode;

  const showModel = Boolean(options?.modelFlag);
  const showEffort =
    Boolean(options?.efforts.length) && (!knownModel || Boolean(knownModel.efforts?.length));
  const steps: Step[] = [
    'cli',
    ...(showModel ? (['model'] as const) : []),
    ...(showEffort ? (['effort'] as const) : []),
    'prompt',
    'run',
  ];
  const stepIndex = Math.max(0, steps.indexOf(step));
  const modelLabel = chosenModel
    ? (options?.models.find((m) => m.value === chosenModel)?.label ?? chosenModel)
    : undefined;
  const effortLabel = chosenEffort ? EFFORT_LABELS[chosenEffort] : undefined;
  const customModel = chosenModel && !knownModel ? chosenModel : '';

  // Closing the dialog (or leaving the result) stops a review that is still running.
  useEffect(
    () => () => {
      if (requestRef.current) void window.runova.pullRequests.cancelAi(requestRef.current);
    },
    [],
  );

  function pickCli(next: string): void {
    if (next === cli?.id) return;
    setCliId(next);
    // Models and efforts belong to one CLI, so a pick for the last one does not carry over.
    setModel(undefined);
    setEffort(undefined);
  }

  function pickModel(next: string | undefined): void {
    setCliId(cli?.id ?? null);
    setModel(next);
  }

  function remember(): void {
    usePrReviewSetupStore.getState().remember({
      cliId: cli?.id ?? null,
      model: chosenModel,
      effort: chosenEffort,
      mode: chosenMode,
    });
  }

  function startHere(): void {
    if (!cli) return;
    remember();
    const requestId = crypto.randomUUID();
    requestRef.current = requestId;
    setReview('');
    setPhase({ kind: 'reviewing' });
    void window.runova.pullRequests
      .localReview(project.id, requestId, {
        instructions,
        cliId: cli.id,
        model: chosenModel,
        effort: chosenEffort,
      })
      .then((result) => {
        if (requestRef.current !== requestId || result.cancelled) return;
        requestRef.current = null;
        if (result.ok && result.text) {
          setReview(result.text.trim());
          setPhase({ kind: 'ready', cliName: result.cliName ?? null });
        } else {
          setPhase({ kind: 'failed', error: result.error ?? 'The CLI did not return a review.' });
        }
      });
  }

  function leaveResult(): void {
    if (requestRef.current) {
      void window.runova.pullRequests.cancelAi(requestRef.current);
      requestRef.current = null;
    }
    setPhase(null);
  }

  function openInWorkspace(): void {
    if (!cli) return;
    remember();
    const ws = useWorkspaceStore.getState().workspaces[project.id];
    const group = ws ? findGroup(ws.root, ws.focusedGroupId) : null;
    const tabId = launchPromptTab(
      project,
      {
        cliId: cli.id,
        prompt: buildWorkspaceReviewPrompt(instructions, pr),
        // The same flags the background run gets; the launch builder places them on the command.
        runArgs: launchDefaultParts(cli.id, { model: chosenModel, effort: chosenEffort }).flatMap(
          (part) => part.args,
        ),
        runLabel: [modelLabel, effortLabel].filter(Boolean).join(' · ') || undefined,
      },
      group?.id,
    );
    if (!tabId) return;
    onOpenChange(false);
    navigate(`/workspace/${project.id}`);
    toast.success(`Starting ${cli.name}`, {
      description:
        'The review prompt goes in as soon as it is ready. Press Enter in the tab to start.',
    });
  }

  async function post(): Promise<void> {
    setPosting(true);
    try {
      if (await onPost(review.trim())) onOpenChange(false);
    } finally {
      setPosting(false);
    }
  }

  const canContinue =
    step === 'cli' ? cli !== null : step === 'prompt' ? !!instructions.trim() : true;

  const description = phase
    ? phase.kind === 'ready' && phase.cliName
      ? `${phase.cliName} reviewed the diff without changing any files. Edit the review, then post it on the pull request.`
      : `${cli?.name ?? 'The CLI'} reads the diff without changing any files. You can edit the review before it is posted.`
    : {
        cli: 'Pick the CLI that reviews the pull request.',
        model: `Pick the model ${cli?.name ?? 'the CLI'} reviews with.`,
        effort: 'Pick how hard the model thinks before it answers.',
        prompt: 'Read what the CLI will be asked, and change or add anything you like.',
        run: 'Choose where the review runs.',
      }[step];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] max-w-2xl flex-col overflow-hidden">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Robot className="h-4 w-4" /> Review #{pr.number} with AI
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <ol className="flex items-center gap-1.5" aria-label="Review steps">
          {steps.map((entry, index) => (
            <li
              key={entry}
              className="flex flex-1 flex-col gap-1"
              aria-current={!phase && index === stepIndex ? 'step' : undefined}
            >
              <span
                className={cn(
                  'h-1 rounded-full transition-colors',
                  phase || index <= stepIndex ? 'bg-primary' : 'bg-border',
                )}
              />
              <span
                className={cn(
                  'text-[11px]',
                  !phase && index === stepIndex
                    ? 'font-medium text-foreground'
                    : 'text-muted-foreground',
                )}
              >
                {STEP_LABEL[entry]}
              </span>
            </li>
          ))}
        </ol>

        <div className="-mx-1 min-h-0 flex-1 space-y-3 overflow-y-auto px-1 py-1">
          {phase ? (
            phase.kind === 'failed' ? (
              <Notice tone="destructive" className="text-[12px]">
                <p className="font-medium text-destructive">Could not review the pull request</p>
                <p className="mt-0.5 text-muted-foreground">{phase.error}</p>
              </Notice>
            ) : (
              <textarea
                value={review}
                aria-label="AI review"
                aria-busy={phase.kind === 'reviewing'}
                disabled={phase.kind === 'reviewing'}
                placeholder={phase.kind === 'reviewing' ? 'Reading the diff…' : ''}
                onChange={(event) => setReview(event.target.value)}
                rows={14}
                className={cn(
                  'field-surface block w-full resize-y px-3.5 py-2 font-mono text-[12px] leading-relaxed outline-none',
                  MULTILINE_FIELD_RADIUS,
                  phase.kind === 'reviewing' && 'shimmer',
                )}
              />
            )
          ) : null}

          {!phase && step === 'cli' ? (
            choices.loading && choices.installed.length === 0 ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Spinner className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
                Looking for installed CLIs…
              </p>
            ) : choices.installed.length === 0 ? (
              <p className="text-sm text-warning">
                No agent CLI is installed. Install one from the AI CLIs tab in Dev Tools.
              </p>
            ) : (
              <div role="radiogroup" aria-label="CLI" className="grid gap-1.5 sm:grid-cols-2">
                {choices.installed.map((choice) => (
                  <OptionCard
                    key={choice.cli.id}
                    checked={cli?.id === choice.cli.id}
                    onSelect={() => pickCli(choice.cli.id)}
                  >
                    <CliLogo cliId={choice.cli.id} className="mt-0.5 h-4 w-4 shrink-0" />
                    <OptionText
                      title={choice.cli.name}
                      detail={
                        choice.cli.promptCommand
                          ? 'Reviews here or in the workspace'
                          : 'Reviews in the workspace only'
                      }
                    />
                  </OptionCard>
                ))}
              </div>
            )
          ) : null}

          {!phase && step === 'model' && options ? (
            <>
              <div role="radiogroup" aria-label="Model" className="grid gap-1.5 sm:grid-cols-2">
                <OptionCard checked={!chosenModel} onSelect={() => pickModel(undefined)}>
                  <OptionText
                    title="CLI default"
                    detail={`Whatever ${cli?.name ?? 'the CLI'} uses when no model is given`}
                  />
                </OptionCard>
                {options.models.map((option) => (
                  <OptionCard
                    key={option.value}
                    checked={chosenModel === option.value}
                    onSelect={() => pickModel(option.value)}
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
                  value={customModel}
                  placeholder={options.modelPlaceholder ?? 'Model name'}
                  spellCheck={false}
                  onChange={(event) => pickModel(event.target.value.trim() || undefined)}
                />
              </div>
            </>
          ) : null}

          {!phase && step === 'effort' && options ? (
            <div role="radiogroup" aria-label="Effort" className="grid gap-1.5 sm:grid-cols-2">
              <OptionCard checked={!chosenEffort} onSelect={() => setEffort(undefined)}>
                <OptionText
                  title="Not set"
                  detail={`${modelLabel ?? cli?.name ?? 'The CLI'} decides`}
                />
              </OptionCard>
              {options.efforts.map((level) => (
                <OptionCard
                  key={level}
                  checked={chosenEffort === level}
                  disabled={!effortFits(level)}
                  onSelect={() => {
                    setCliId(cli?.id ?? null);
                    setEffort(level);
                  }}
                >
                  <OptionText
                    title={EFFORT_LABELS[level]}
                    detail={effortFits(level) ? undefined : `${modelLabel} can't use it`}
                  />
                </OptionCard>
              ))}
            </div>
          ) : null}

          {!phase && step === 'prompt' ? (
            <>
              <Textarea
                value={instructions}
                onChange={(event) => setEdited(event.target.value)}
                spellCheck={false}
                aria-label="Review prompt"
                className="min-h-[16rem] resize-y p-3 font-mono text-[12px] leading-relaxed"
              />
              <div className="flex items-start justify-between gap-3">
                <p className="text-xs text-muted-foreground">
                  The diff is added when the review runs: attached to the prompt when it runs here,
                  or read by the CLI with <code>gh pr diff {pr.number}</code> in the workspace.
                </p>
                {edited !== null && edited !== defaultInstructions ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="shrink-0"
                    onClick={() => setEdited(null)}
                  >
                    <Undo className="h-3.5 w-3.5" /> Reset
                  </Button>
                ) : null}
              </div>
            </>
          ) : null}

          {!phase && step === 'run' ? (
            <>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                {cli ? <CliLogo cliId={cli.id} className="h-4 w-4" /> : null}
                <span className="font-medium text-foreground">{cli?.name}</span>
                <Badge variant="secondary">{modelLabel ?? 'Default model'}</Badge>
                {effortLabel ? <Badge variant="secondary">{effortLabel} effort</Badge> : null}
                {edited !== null && edited !== defaultInstructions ? (
                  <Badge variant="outline">Your prompt</Badge>
                ) : null}
              </div>
              <div role="radiogroup" aria-label="Where it runs" className="grid gap-1.5">
                <OptionCard
                  checked={chosenMode === 'here'}
                  disabled={!canRunHere}
                  onSelect={() => setMode('here')}
                >
                  <MessageSquare className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                  <OptionText
                    title="Review here, then post"
                    detail={
                      canRunHere
                        ? `${cli?.name} reads the diff in the background without changing any files. You edit the review, then post it as a comment.`
                        : `${cli?.name} has no background mode, so it can only review in the workspace.`
                    }
                  />
                </OptionCard>
                <OptionCard
                  checked={chosenMode === 'workspace'}
                  onSelect={() => setMode('workspace')}
                >
                  <TerminalSquare className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                  <OptionText
                    title="Open in the workspace"
                    detail={`${cli?.name} opens in a new tab with the prompt typed in. Press Enter to start the review, then keep working with it in the same session.`}
                  />
                </OptionCard>
              </div>
            </>
          ) : null}
        </div>

        <DialogFooter className="sm:justify-between">
          {phase ? (
            <>
              <Button variant="ghost" disabled={posting} onClick={leaveResult}>
                <ArrowLeft className="h-4 w-4" /> Back
              </Button>
              <div className="flex items-center gap-2">
                {phase.kind === 'failed' ? (
                  <Button variant="soft" onClick={startHere}>
                    Try again
                  </Button>
                ) : null}
                <Button
                  onClick={() => void post()}
                  disabled={phase.kind !== 'ready' || !review.trim() || posting}
                >
                  {posting || phase.kind === 'reviewing' ? (
                    <Spinner className="h-4 w-4 animate-spin motion-reduce:animate-none" />
                  ) : (
                    <MessageSquare className="h-4 w-4" />
                  )}
                  {phase.kind === 'reviewing' ? 'Reviewing…' : 'Post as comment'}
                </Button>
              </div>
            </>
          ) : (
            <>
              <Button
                variant="ghost"
                disabled={stepIndex === 0}
                onClick={() => setStep(steps[stepIndex - 1] ?? 'cli')}
              >
                <ArrowLeft className="h-4 w-4" /> Back
              </Button>
              {step === 'run' ? (
                chosenMode === 'here' ? (
                  <Button disabled={!cli || !instructions.trim()} onClick={startHere}>
                    <Play className="h-4 w-4" /> Start review
                  </Button>
                ) : (
                  <Button disabled={!cli || !instructions.trim()} onClick={openInWorkspace}>
                    <TerminalSquare className="h-4 w-4" /> Open in workspace
                  </Button>
                )
              ) : (
                <Button
                  disabled={!canContinue}
                  onClick={() => setStep(steps[stepIndex + 1] ?? 'run')}
                >
                  Continue <ArrowRight className="h-4 w-4" />
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
