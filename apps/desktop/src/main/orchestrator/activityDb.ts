import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  ACTIVITY_KINDS,
  type ActivityActor,
  type ActivityEntry,
  type ActivityKind,
  type AgentTeam,
  type EffortLevel,
  type RunPhase,
  redactHealthText,
} from '@runova/core';
import Database from 'better-sqlite3';
import type {
  ActivityPage,
  ActivityPerson,
  ActivityQuery,
  RunRecord,
  StoredActivity,
} from '../../shared/orchestratorTypes';

/**
 * The orchestrator's activity log (E148): who decided, built, asked, answered and reviewed, kept
 * for good. Entries are only added and read. The one thing that removes any is the user deleting
 * a run's history.
 */

/** Test output and reports are kept as their end, where the result is. */
const DETAIL_LIMIT = 24_000;
const SUMMARY_LIMIT = 1_000;
const PAGE = 100;
const PAGE_MAX = 500;

interface ActivityRow {
  seq: number;
  id: string;
  run_id: string;
  project_id: string;
  task_id: string | null;
  at: number;
  kind: string;
  actor_kind: string;
  actor_seat: string | null;
  actor_name: string;
  actor_role: string | null;
  cli_id: string | null;
  model: string | null;
  effort: string | null;
  summary: string;
  detail: string;
  stage: string | null;
  result: string | null;
  question_id: string | null;
}

interface RunRow {
  id: string;
  project_id: string;
  title: string;
  goal: string | null;
  team: string;
  phase: string;
  tasks: string;
  tokens: number;
  created_at: number;
  ended_at: number | null;
}

/** `%`, `_` and the escape character mean themselves in a search. */
function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/** The end of a long text, without secrets. Cut after the redaction, so no half secret stays. */
function tail(text: string, limit: number): string {
  const clean = redactHealthText(text);
  return clean.length > limit ? `[cut]\n${clean.slice(-limit)}` : clean;
}

function toEntry(row: ActivityRow): StoredActivity {
  return {
    seq: row.seq,
    id: row.id,
    runId: row.run_id,
    projectId: row.project_id,
    taskId: row.task_id,
    at: row.at,
    kind: row.kind as ActivityKind,
    actor: {
      kind: row.actor_kind as ActivityActor['kind'],
      seatId: row.actor_seat,
      name: row.actor_name,
      role: row.actor_role,
      cliId: row.cli_id,
      model: row.model,
      effort: row.effort as EffortLevel | null,
    },
    summary: row.summary,
    detail: row.detail,
    stage: row.stage,
    result: row.result,
    questionId: row.question_id,
  };
}

function parseOr<T>(text: string, fallback: T): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

const GONE_TEAM: AgentTeam = {
  id: '',
  name: 'Unknown team',
  description: '',
  head: { name: 'Head', cliId: '', model: null, effort: null, instructions: '' },
  members: [],
};

function toRun(row: RunRow): RunRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    goal: row.goal,
    team: parseOr(row.team, GONE_TEAM),
    phase: row.phase as RunPhase,
    tasks: parseOr(row.tasks, []),
    tokens: row.tokens,
    createdAt: row.created_at,
    endedAt: row.ended_at,
  };
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS activity (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    run_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    task_id TEXT,
    at INTEGER NOT NULL,
    kind TEXT NOT NULL,
    actor_kind TEXT NOT NULL,
    actor_seat TEXT,
    actor_name TEXT NOT NULL,
    actor_role TEXT,
    cli_id TEXT,
    model TEXT,
    effort TEXT,
    summary TEXT NOT NULL,
    detail TEXT NOT NULL,
    stage TEXT,
    result TEXT,
    question_id TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_activity_run ON activity(run_id, seq);
  CREATE INDEX IF NOT EXISTS idx_activity_project_task ON activity(project_id, task_id, seq);
  CREATE TABLE IF NOT EXISTS runs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    title TEXT NOT NULL,
    goal TEXT,
    team TEXT NOT NULL,
    phase TEXT NOT NULL,
    tasks TEXT NOT NULL,
    tokens INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    ended_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_runs_project ON runs(project_id, created_at DESC);
`;

/**
 * The text of every statement is fixed. A filter that is not set is a null parameter, and the
 * kinds travel as one JSON parameter, so nothing is ever put together from what was asked for.
 */
const FILTER = `
  (@projectId IS NULL OR project_id = @projectId)
  AND (@runId IS NULL OR run_id = @runId)
  AND (@taskId IS NULL OR task_id = @taskId)
  AND (@actor IS NULL OR actor_name = @actor)
  AND (@kinds IS NULL OR kind IN (SELECT value FROM json_each(@kinds)))
  AND (@like IS NULL
    OR summary LIKE @like ESCAPE '\\'
    OR detail LIKE @like ESCAPE '\\'
    OR actor_name LIKE @like ESCAPE '\\'
    OR task_id LIKE @like ESCAPE '\\')`;

export interface ActivityDb {
  /** Adds entries that are not there yet. */
  add(entries: readonly ActivityEntry[]): void;
  query(query: ActivityQuery): ActivityPage;
  /** Everything that happened to a task, oldest first, across all of its runs. */
  forTask(projectId: string, taskId: string): StoredActivity[];
  /** A whole run, oldest first. */
  forRun(runId: string): StoredActivity[];
  people(scope: { projectId?: string | null; runId?: string | null }): ActivityPerson[];
  saveRun(run: RunRecord): void;
  /** Newest first. */
  runs(projectId?: string | null, limit?: number): RunRecord[];
  run(runId: string): RunRecord | null;
  /** The user deletes a run and everything in its history. */
  removeRun(runId: string): void;
  close(): void;
}

export function openActivityDb(path: string): ActivityDb {
  mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.exec(SCHEMA);

  const insert = db.prepare(
    `INSERT OR IGNORE INTO activity (
       id, run_id, project_id, task_id, at, kind, actor_kind, actor_seat, actor_name, actor_role,
       cli_id, model, effort, summary, detail, stage, result, question_id
     ) VALUES (
       @id, @runId, @projectId, @taskId, @at, @kind, @actorKind, @actorSeat, @actorName, @actorRole,
       @cliId, @model, @effort, @summary, @detail, @stage, @result, @questionId
     )`,
  );
  const insertAll = db.transaction((entries: readonly ActivityEntry[]) => {
    for (const entry of entries) {
      insert.run({
        id: entry.id,
        runId: entry.runId,
        projectId: entry.projectId,
        taskId: entry.taskId,
        at: entry.at,
        kind: entry.kind,
        actorKind: entry.actor.kind,
        actorSeat: entry.actor.seatId,
        actorName: entry.actor.name,
        actorRole: entry.actor.role,
        cliId: entry.actor.cliId,
        model: entry.actor.model,
        effort: entry.actor.effort,
        summary: tail(entry.summary, SUMMARY_LIMIT),
        detail: tail(entry.detail, DETAIL_LIMIT),
        stage: entry.stage,
        result: entry.result,
        questionId: entry.questionId,
      });
    }
  });
  const removeAll = db.transaction((runId: string) => {
    db.prepare('DELETE FROM activity WHERE run_id = ?').run(runId);
    db.prepare('DELETE FROM runs WHERE id = ?').run(runId);
  });

  return {
    add(entries) {
      if (entries.length > 0) insertAll(entries);
    },

    query(query) {
      const limit = Math.min(PAGE_MAX, Math.max(1, Math.round(query.limit ?? PAGE)));
      const text = query.text?.trim();
      const kinds = query.kinds?.filter((kind) => ACTIVITY_KINDS.includes(kind)) ?? [];
      const rows = db
        .prepare(
          `SELECT * FROM activity
           WHERE (@before IS NULL OR seq < @before) AND ${FILTER}
           ORDER BY seq DESC LIMIT @limit`,
        )
        .all({
          before: query.before ?? null,
          projectId: query.projectId ?? null,
          runId: query.runId ?? null,
          taskId: query.taskId ?? null,
          actor: query.actor ?? null,
          kinds: kinds.length > 0 ? JSON.stringify(kinds) : null,
          like: text ? `%${escapeLike(text)}%` : null,
          // One more than asked for tells whether there is another page.
          limit: limit + 1,
        }) as ActivityRow[];
      const page = rows.slice(0, limit);
      return {
        entries: page.map(toEntry),
        next: rows.length > limit ? (page[page.length - 1]?.seq ?? null) : null,
      };
    },

    forTask(projectId, taskId) {
      const rows = db
        .prepare('SELECT * FROM activity WHERE project_id = ? AND task_id = ? ORDER BY seq')
        .all(projectId, taskId) as ActivityRow[];
      return rows.map(toEntry);
    },

    forRun(runId) {
      const rows = db
        .prepare('SELECT * FROM activity WHERE run_id = ? ORDER BY seq')
        .all(runId) as ActivityRow[];
      return rows.map(toEntry);
    },

    people({ projectId, runId }) {
      return db
        .prepare(
          `SELECT actor_name AS name, actor_kind AS kind, COUNT(*) AS entries FROM activity
           WHERE (@projectId IS NULL OR project_id = @projectId)
             AND (@runId IS NULL OR run_id = @runId)
           GROUP BY actor_name, actor_kind
           ORDER BY entries DESC, name`,
        )
        .all({ projectId: projectId ?? null, runId: runId ?? null }) as ActivityPerson[];
    },

    saveRun(run) {
      db.prepare(
        `INSERT INTO runs (id, project_id, title, goal, team, phase, tasks, tokens, created_at, ended_at)
         VALUES (@id, @projectId, @title, @goal, @team, @phase, @tasks, @tokens, @createdAt, @endedAt)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title, goal = excluded.goal, team = excluded.team,
           phase = excluded.phase, tasks = excluded.tasks, tokens = excluded.tokens,
           ended_at = excluded.ended_at`,
      ).run({
        id: run.id,
        projectId: run.projectId,
        title: run.title,
        goal: run.goal,
        team: JSON.stringify(run.team),
        phase: run.phase,
        tasks: JSON.stringify(run.tasks),
        tokens: run.tokens,
        createdAt: run.createdAt,
        endedAt: run.endedAt,
      });
    },

    runs(projectId, limit = 100) {
      const rows = db
        .prepare(
          `SELECT * FROM runs WHERE (@projectId IS NULL OR project_id = @projectId)
           ORDER BY created_at DESC, rowid DESC LIMIT @limit`,
        )
        .all({ projectId: projectId ?? null, limit }) as RunRow[];
      return rows.map(toRun);
    },

    run(runId) {
      const row = db.prepare('SELECT * FROM runs WHERE id = ?').get(runId) as RunRow | undefined;
      return row ? toRun(row) : null;
    },

    removeRun(runId) {
      removeAll(runId);
    },

    close() {
      db.close();
    },
  };
}
