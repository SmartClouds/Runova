import { renderActivityMarkdown } from '@runova/core';
import type { ActivityDb } from './activityDb';

export type RunExportFormat = 'markdown' | 'json';

export interface RunExport {
  fileName: string;
  content: string;
}

/** A run's whole history as one file, or null when there is no such run. */
export function exportRun(
  db: Pick<ActivityDb, 'run' | 'forRun'>,
  runId: string,
  format: RunExportFormat,
): RunExport | null {
  const run = db.run(runId);
  if (!run) return null;
  const entries = db.forRun(runId);
  const slug =
    run.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'run';
  const day = new Date(run.createdAt).toISOString().slice(0, 10);
  const name = `${day}-${slug}`;
  if (format === 'json') {
    return {
      fileName: `${name}.json`,
      content: `${JSON.stringify({ run, entries }, null, 2)}\n`,
    };
  }
  return {
    fileName: `${name}.md`,
    content: renderActivityMarkdown({
      title: run.title,
      entries,
      taskTitles: Object.fromEntries(run.tasks.map((task) => [task.id, task.title])),
    }),
  };
}
