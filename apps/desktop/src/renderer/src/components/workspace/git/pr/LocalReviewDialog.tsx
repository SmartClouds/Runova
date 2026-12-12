import {
  buildLocalReviewInstructions,
  buildWorkspaceReviewPrompt,
  findGroup,
  launchDefaultParts,
  type Project,
  type PullRequestInfo,
} from '@runova/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { CliLogo } from '@/components/cliLogos';
import { useForge } from '@/components/forge/ForgeProvider';
import {
  ArrowLeft,
  ArrowRight,
  MessageSquare,
  Play,
  Robot,
  Spinner,
  TerminalSquare,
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
import { MULTILINE_FIELD_RADIUS } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { launchPromptTab } from '@/lib/workspace/launch';
import type { PrReviewMode } from '@/stores/prReviewSetupStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import {
  OptionCard,
  OptionText,
  ReviewSetupStep,
  ReviewStepper,
  useReviewSetup,
} from './ReviewSetupSteps';

/** A background review, once it has been started from the last step. */
type Phase =
  | { kind: 'reviewing' }
  | { kind: 'ready'; cliName: string | null }
  | { kind: 'failed'; error: string };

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
  const { words, kind } = useForge();
  const navigate = useNavigate();
  const defaultInstructions = useMemo(() => buildLocalReviewInstructions(pr, kind), [pr, kind]);
  const setup = useReviewSetup(project, defaultInstructions, ['run' as const]);
  const { cli, step, chosenModel, chosenEffort, modelLabel, effortLabel, instructions } = setup;
  const [mode, setMode] = useState<PrReviewMode>(setup.rememberedMode);
  const [phase, setPhase] = useState<Phase | null>(null);
  const [review, setReview] = useState('');
  const [posting, setPosting] = useState(false);
  const requestRef = useRef<string | null>(null);
  const canRunHere = Boolean(cli?.promptCommand);
  const chosenMode: PrReviewMode = mode === 'here' && !canRunHere ? 'workspace' : mode;

  // Closing the dialog (or leaving the result) stops a review that is still running.
  useEffect(
    () => () => {
      if (requestRef.current) void window.runova.pullRequests.cancelAi(requestRef.current);
    },
    [],
  );

  function remember(): void {
    setup.remember(chosenMode);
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
        prompt: buildWorkspaceReviewPrompt(instructions, pr, kind),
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

  const description = phase
    ? phase.kind === 'ready' && phase.cliName
      ? `${phase.cliName} reviewed the diff without changing any files. Edit the review, then post it on the ${words.change}.`
      : `${cli?.name ?? 'The CLI'} reads the diff without changing any files. You can edit the review before it is posted.`
    : {
        cli: `Pick the CLI that reviews the ${words.change}.`,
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

        <ReviewStepper steps={setup.steps} stepIndex={setup.stepIndex} done={phase !== null} />

        <div className="-mx-1 min-h-0 flex-1 space-y-3 overflow-y-auto px-1 py-1">
          {phase ? (
            phase.kind === 'failed' ? (
              <Notice tone="destructive" className="text-[12px]">
                <p className="font-medium text-destructive">Could not review the {words.change}</p>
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

          {!phase ? (
            <ReviewSetupStep
              setup={setup}
              cliDetail={(choice) =>
                choice.promptCommand
                  ? 'Reviews here or in the workspace'
                  : 'Reviews in the workspace only'
              }
              promptHint={
                <>
                  The diff is added when the review runs: attached to the prompt when it runs here,
                  or read by the CLI with{' '}
                  <code>
                    {kind === 'gitlab'
                      ? `git diff origin/${pr.base}...HEAD`
                      : `gh pr diff ${pr.number}`}
                  </code>{' '}
                  in the workspace.
                </>
              }
            />
          ) : null}

          {!phase && step === 'run' ? (
            <>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                {cli ? <CliLogo cliId={cli.id} className="h-4 w-4" /> : null}
                <span className="font-medium text-foreground">{cli?.name}</span>
                <Badge variant="secondary">{modelLabel ?? 'Default model'}</Badge>
                {effortLabel ? <Badge variant="secondary">{effortLabel} effort</Badge> : null}
                {setup.promptEdited ? <Badge variant="outline">Your prompt</Badge> : null}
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
              <Button variant="ghost" disabled={setup.stepIndex === 0} onClick={setup.back}>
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
                <Button disabled={!setup.canContinue} onClick={setup.next}>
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
