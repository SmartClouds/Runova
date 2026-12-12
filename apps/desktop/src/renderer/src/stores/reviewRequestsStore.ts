import type { ReviewFinding } from '@runova/core';
import type {
  LocalReviewInput,
  PullRequestReviewEvent,
  RequestedReviewFinding,
} from '@shared/apiTypes';
import { create } from 'zustand';

/** What the user decided about one finding. Only the valid ones go to GitHub. */
export type FindingDecision = 'pending' | 'valid' | 'dismissed';

/** One pull request's AI review, from the run to the posted review. */
export interface ReviewDraft {
  phase: 'running' | 'ready' | 'failed' | 'posted';
  requestId: string | null;
  startedAt: number;
  /** The head commit the review read, which its line comments are pinned to. */
  commitId: string;
  cliName: string | null;
  error?: string;
  summary: string;
  /** The CLI answered in prose, so there is a summary and no findings. */
  unstructured: boolean;
  findings: RequestedReviewFinding[];
  decisions: Record<string, FindingDecision>;
  event: PullRequestReviewEvent;
  postedUrl?: string;
  inlineComments?: number;
  /** Something about the posted review that did not take. */
  note?: string;
  folded?: boolean;
}

interface ReviewRequestsState {
  drafts: Record<string, ReviewDraft>;
  cancel: (key: string) => void;
  decide: (key: string, id: string, decision: FindingDecision) => void;
  decideAll: (key: string, decision: FindingDecision) => void;
  editFinding: (
    key: string,
    id: string,
    patch: Partial<Pick<ReviewFinding, 'title' | 'body'>>,
  ) => void;
  setSummary: (key: string, summary: string) => void;
  setEvent: (key: string, event: PullRequestReviewEvent) => void;
  posted: (
    key: string,
    result: { url: string; inlineComments: number; folded: boolean; note?: string },
  ) => void;
  discard: (key: string) => void;
}

/** One key per pull request. GitHub names are case-insensitive, so the key is too. */
export function reviewKey(repo: string, number: number): string {
  return `${repo.toLowerCase()}#${number}`;
}

function without(drafts: Record<string, ReviewDraft>, key: string): Record<string, ReviewDraft> {
  const next = { ...drafts };
  delete next[key];
  return next;
}

/**
 * The AI reviews of review requests, kept in memory for the session (never on disk). A review
 * keeps running when the user picks another pull request or closes the GitHub view, and its
 * triage is still there when they come back.
 */
export const useReviewRequestsStore = create<ReviewRequestsState>()((set, get) => {
  const update = (key: string, change: (draft: ReviewDraft) => Partial<ReviewDraft>) =>
    set((state) => {
      const draft = state.drafts[key];
      if (!draft) return state;
      return { drafts: { ...state.drafts, [key]: { ...draft, ...change(draft) } } };
    });

  return {
    drafts: {},
    cancel: (key) => {
      const draft = get().drafts[key];
      if (draft?.requestId) void window.runova.pullRequests.cancelAi(draft.requestId);
      set((state) => ({ drafts: without(state.drafts, key) }));
    },
    decide: (key, id, decision) =>
      update(key, (draft) => ({ decisions: { ...draft.decisions, [id]: decision } })),
    decideAll: (key, decision) =>
      update(key, (draft) => ({
        decisions: Object.fromEntries(draft.findings.map((finding) => [finding.id, decision])),
      })),
    editFinding: (key, id, patch) =>
      update(key, (draft) => ({
        findings: draft.findings.map((finding) =>
          finding.id === id ? { ...finding, ...patch } : finding,
        ),
      })),
    setSummary: (key, summary) => update(key, () => ({ summary })),
    setEvent: (key, event) => update(key, () => ({ event })),
    posted: (key, result) =>
      update(key, () => ({
        phase: 'posted',
        postedUrl: result.url,
        inlineComments: result.inlineComments,
        folded: result.folded,
        note: result.note,
      })),
    discard: (key) => set((state) => ({ drafts: without(state.drafts, key) })),
  };
});

/** The findings the user marked valid, as they edited them, in the order the CLI gave them. */
export function validFindings(draft: ReviewDraft | undefined): RequestedReviewFinding[] {
  if (!draft) return [];
  return draft.findings.filter((finding) => draft.decisions[finding.id] === 'valid');
}

/**
 * Starts an AI review of one pull request. A review already running for it is stopped first, and
 * an answer that arrives after a cancel or a newer start is dropped.
 */
export async function startRequestedReview({
  projectId,
  repo,
  number,
  commitId,
  cliName,
  input,
}: {
  projectId: string;
  repo: string;
  number: number;
  commitId: string;
  /** The CLI's name, to say who is reading while it runs. */
  cliName?: string;
  input: LocalReviewInput;
}): Promise<void> {
  const key = reviewKey(repo, number);
  const store = useReviewRequestsStore;
  const previous = store.getState().drafts[key];
  if (previous?.phase === 'running' && previous.requestId) {
    void window.runova.pullRequests.cancelAi(previous.requestId);
  }
  const requestId = crypto.randomUUID();
  store.setState((state) => ({
    drafts: {
      ...state.drafts,
      [key]: {
        phase: 'running',
        requestId,
        startedAt: Date.now(),
        commitId,
        cliName: cliName ?? null,
        summary: '',
        unstructured: false,
        findings: [],
        decisions: {},
        event: 'COMMENT',
      },
    },
  }));
  const result = await window.runova.pullRequests.requestedReview(projectId, requestId, {
    repo,
    number,
    ...input,
  });
  const current = store.getState().drafts[key];
  if (current?.requestId !== requestId) return;
  if (result.cancelled) {
    store.setState((state) => ({ drafts: without(state.drafts, key) }));
    return;
  }
  const findings = result.findings ?? [];
  store.setState((state) => ({
    drafts: {
      ...state.drafts,
      [key]: result.ok
        ? {
            ...current,
            phase: 'ready',
            requestId: null,
            cliName: result.cliName ?? current.cliName,
            summary: result.summary ?? '',
            unstructured: result.unstructured ?? false,
            findings,
            decisions: Object.fromEntries(findings.map((finding) => [finding.id, 'pending'])),
          }
        : {
            ...current,
            phase: 'failed',
            requestId: null,
            cliName: result.cliName ?? current.cliName,
            error: result.error ?? 'The CLI did not return a review.',
          },
    },
  }));
}
