import { buildRequestedReviewInstructions, type Project } from '@runova/core';
import type { GithubReviewPullRequest } from '@shared/apiTypes';
import { useMemo } from 'react';
import { CliLogo } from '@/components/cliLogos';
import { useForge } from '@/components/forge/ForgeProvider';
import { ArrowLeft, ArrowRight, Play, Robot } from '@/components/icons';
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
import { startRequestedReview } from '@/stores/reviewRequestsStore';
import { ReviewSetupStep, ReviewStepper, useReviewSetup } from '../../pr/ReviewSetupSteps';

const DESCRIPTION = {
  cli: 'Pick the CLI that does the review.',
  model: 'Pick the model it reviews with.',
  effort: 'Pick how hard the model thinks before it answers.',
  prompt: 'Read what the CLI will be asked, and change or add anything you like.',
} as const;

/**
 * "Review with AI" for a coworker's pull request: the same CLI, model, effort and prompt steps as
 * the branch's own review, then it runs in the background. The review lives on in the store, so
 * the dialog closes as soon as it starts.
 */
export function RequestedReviewSetupDialog({
  project,
  pr,
  open,
  onOpenChange,
}: {
  project: Project;
  pr: GithubReviewPullRequest;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}): React.JSX.Element {
  const { words, kind } = useForge();
  const defaultInstructions = useMemo(
    () =>
      buildRequestedReviewInstructions(
        {
          number: pr.number,
          title: pr.title,
          author: pr.author,
          repo: pr.repo,
          head: pr.headRefName,
          base: pr.baseRefName,
        },
        kind,
      ),
    [kind, pr.number, pr.title, pr.author, pr.repo, pr.headRefName, pr.baseRefName],
  );
  const setup = useReviewSetup(project, defaultInstructions);
  const { cli, step } = setup;
  const last = setup.stepIndex === setup.steps.length - 1;
  const canRun = Boolean(cli?.promptCommand);

  function start(): void {
    if (!cli || !canRun) return;
    setup.remember('here');
    void startRequestedReview({
      projectId: project.id,
      repo: pr.repo,
      number: pr.number,
      commitId: pr.headRefOid,
      cliName: cli.name,
      input: {
        instructions: setup.instructions,
        cliId: cli.id,
        model: setup.chosenModel,
        effort: setup.chosenEffort,
      },
    });
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] max-w-2xl flex-col overflow-hidden">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Robot className="h-4 w-4" /> Review {words.sigil}
            {pr.number} with AI
          </DialogTitle>
          <DialogDescription>{DESCRIPTION[step]}</DialogDescription>
        </DialogHeader>

        <ReviewStepper steps={setup.steps} stepIndex={setup.stepIndex} done={false} />

        <div className="-mx-1 min-h-0 flex-1 space-y-3 overflow-y-auto px-1 py-1">
          <ReviewSetupStep
            setup={setup}
            cliDetail={(choice) =>
              choice.promptCommand
                ? 'Reviews in the background'
                : 'Has no background mode, so it cannot review here'
            }
            promptHint={
              <>
                The diff comes from {words.name} when the review runs, so nothing is checked out.
                The CLI is also asked to list its findings in a fixed shape, one per file and line.
              </>
            }
          />
          {last ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {cli ? <CliLogo cliId={cli.id} className="h-4 w-4" /> : null}
              <span className="font-medium text-foreground">{cli?.name}</span>
              <Badge variant="secondary">{setup.modelLabel ?? 'Default model'}</Badge>
              {setup.effortLabel ? (
                <Badge variant="secondary">{setup.effortLabel} effort</Badge>
              ) : null}
              {setup.promptEdited ? <Badge variant="outline">Your prompt</Badge> : null}
            </div>
          ) : null}
          {last && cli && !canRun ? (
            <Notice tone="warning" className="text-[12px]">
              {cli.name} has no background mode. Go back and pick another CLI.
            </Notice>
          ) : null}
        </div>

        <DialogFooter className="sm:justify-between">
          <Button variant="ghost" disabled={setup.stepIndex === 0} onClick={setup.back}>
            <ArrowLeft className="h-4 w-4" /> Back
          </Button>
          {last ? (
            <Button disabled={!cli || !canRun || !setup.instructions.trim()} onClick={start}>
              <Play className="h-4 w-4" /> Start review
            </Button>
          ) : (
            <Button disabled={!setup.canContinue} onClick={setup.next}>
              Continue <ArrowRight className="h-4 w-4" />
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
