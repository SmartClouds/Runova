import {
  type ActivityEntry,
  itemFileName,
  nextItemId,
  type OrchestrationState,
  type RelayItemKind,
  renderItemFile,
} from '@runova/core';
import { appendJournal, itemIds, readItems, writeItemFile } from '../relay/planFiles';
import type { RelayFolder } from '../relay/taskFiles';

/**
 * What a run leaves in the project itself (E149): its decisions and answered questions become
 * records next to the tasks, and each finished session a line in its task's journal, as Relay
 * writes them. The full story stays in the activity log; these are the parts worth committing.
 */

export interface PlanRecorderDeps {
  folder(projectId: string, docsFolder: string): Promise<RelayFolder>;
  changed(projectId: string): void;
}

export interface PlanRecorder {
  record(state: OrchestrationState, entry: ActivityEntry): void;
  /** Resolves when everything asked for so far is written. */
  settled(): Promise<void>;
}

function day(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

function title(text: string): string {
  const line = text.split('\n')[0]?.replace(/\s+/g, ' ').trim() ?? '';
  return line.length > 100 ? `${line.slice(0, 97).trimEnd()}...` : line;
}

export function createPlanRecorder(deps: PlanRecorderDeps): PlanRecorder {
  /** One write at a time, so two records never take the same id. */
  let chain: Promise<unknown> = Promise.resolve();

  async function writeNew(
    folder: RelayFolder,
    kind: RelayItemKind,
    draft: Omit<Parameters<typeof renderItemFile>[0], 'kind' | 'id'>,
  ): Promise<void> {
    const id = nextItemId(kind, (await itemIds(folder))[kind]);
    const file = itemFileName(id, draft.title);
    await writeItemFile(folder, kind, file, renderItemFile({ ...draft, kind, id }));
  }

  async function writeAnswer(
    folder: RelayFolder,
    state: OrchestrationState,
    entry: ActivityEntry,
  ): Promise<void> {
    const question = state.questions.find((item) => item.id === entry.questionId);
    if (!question?.answer) return;
    const draft = {
      title: title(question.text),
      status: 'answered',
      task: question.taskId,
      owner: entry.actor.name,
      created: day(question.askedAt),
      sections: {
        Question: [
          question.text,
          question.options.length > 0
            ? `Options:\n${question.options.map((option) => `- ${option}`).join('\n')}`
            : '',
          `Asked by ${question.fromName}.`,
        ]
          .filter(Boolean)
          .join('\n\n'),
        Answer: `${question.answer.text}\n\nAnswered by ${entry.actor.name}.`,
      },
    };
    // A correction replaces the answer it corrects.
    const known = (await readItems(folder, 'question')).find(
      (item) =>
        item.title === draft.title && item.task === draft.task && item.created === draft.created,
    );
    if (!known) return writeNew(folder, 'question', draft);
    const content = renderItemFile({ ...draft, kind: 'question', id: known.id });
    await writeItemFile(folder, 'question', known.file, content);
  }

  async function write(state: OrchestrationState, entry: ActivityEntry): Promise<boolean> {
    if (entry.kind === 'answer' || entry.kind === 'correction') {
      await writeAnswer(await deps.folder(state.projectId, state.docsFolder), state, entry);
      return true;
    }
    if (entry.kind === 'decision') {
      await writeNew(await deps.folder(state.projectId, state.docsFolder), 'decision', {
        title: title(entry.summary),
        status: 'accepted',
        task: entry.taskId,
        owner: entry.actor.name,
        created: day(entry.at),
        sections: { Context: entry.detail, Decision: entry.summary },
      });
      return true;
    }
    const task = state.tasks.find((item) => item.id === entry.taskId);
    if (entry.kind !== 'work' || entry.result !== 'finished' || !task || !entry.actor.cliId) {
      return false;
    }
    await appendJournal(await deps.folder(state.projectId, state.docsFolder), task.id, {
      at: new Date(entry.at).toISOString(),
      legNo: task.sessions,
      cliId: entry.actor.cliId,
      model: entry.actor.model,
      effort: entry.actor.effort,
      result: entry.stage === 'build' ? 'done' : 'continue',
      tests: null,
      peakContextTokens: task.session?.contextTokens ?? null,
      minutes: task.session
        ? Math.max(0, Math.round((entry.at - task.session.startedAt) / 60_000))
        : null,
      commit: null,
      attempt: null,
    });
    return true;
  }

  return {
    record(state, entry) {
      chain = chain
        .then(() => write(state, entry))
        .then((wrote) => {
          if (wrote) deps.changed(state.projectId);
        })
        // The activity log has it either way.
        .catch(() => undefined);
    },
    async settled() {
      await chain;
    },
  };
}
