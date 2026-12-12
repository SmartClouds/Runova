import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { isTaskActive, REPORT_OUTCOMES, renderReport } from '@runova/core';
import { z } from 'zod';
import { type McpBridgeTool, mcpBridgeScriptSource } from '../relay/mcp/bridgeScript';
import { mcpLaunchArgs, type SessionMcpServer } from '../relay/mcp/config';
import type { OrchestratorDriver } from './driver';

/**
 * The tools an agent of a team gets (E149), for the CLIs that take an MCP server on their command
 * line. They are a shortcut: the report file works without them. An agent names only its session,
 * so it can not reach another task or project.
 */

export const TEAM_MCP_SERVER = 'runova_team';

const empty = { type: 'object', properties: {}, additionalProperties: false };
const text = (description: string) => ({ type: 'string', description });

const TOOLS: McpBridgeTool[] = [
  {
    name: 'report_turn',
    description:
      'Write the report that ends your turn. Call it as the very last thing you do, every time you stop, then stop. With outcome question, the answer comes as your next message.',
    inputSchema: {
      type: 'object',
      properties: {
        outcome: { type: 'string', enum: [...REPORT_OUTCOMES] },
        summary: text('One line on what this turn did.'),
        details: text('What you did, for the reviewer.'),
        decisions: {
          type: 'array',
          items: {
            type: 'object',
            properties: { title: text('What you chose.'), why: text('Why.') },
            required: ['title', 'why'],
            additionalProperties: false,
          },
        },
        question: text('What you need to know, with outcome question.'),
        options: { type: 'array', items: { type: 'string' } },
        next: text('Where a fresh session goes on, with outcome continue.'),
      },
      required: ['outcome', 'summary'],
      additionalProperties: false,
    },
  },
  {
    name: 'log_decision',
    description:
      'Put a choice you just made, and why, in the activity log the user reads. For choices someone could ask about later.',
    inputSchema: {
      type: 'object',
      properties: { title: text('What you chose, in one line.'), why: text('Why.') },
      required: ['title', 'why'],
      additionalProperties: false,
    },
  },
  {
    name: 'team_status',
    description:
      'Your task, its stage, and what the rest of the team is working on right now, so you stay out of their way.',
    inputSchema: empty,
  },
];

const SERVER: SessionMcpServer = {
  name: TEAM_MCP_SERVER,
  scriptFile: 'team-mcp.cjs',
  claudeFile: 'team-mcp.json',
  copilotFile: 'team-copilot-mcp.json',
  source: (portFile) =>
    mcpBridgeScriptSource({
      portFile,
      server: TEAM_MCP_SERVER,
      tools: TOOLS,
      outside: 'This session was not started by a team in Runova.',
    }),
};

export function teamMcpLaunchArgs(cliId: string): Promise<string[]> {
  return mcpLaunchArgs(cliId, SERVER);
}

const requestSchema = z.object({
  sessionId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  tool: z.string(),
  args: z.record(z.string(), z.unknown()).default({}),
});

const reportSchema = z
  .object({
    outcome: z.enum(REPORT_OUTCOMES),
    summary: z.string().min(1).max(500),
    details: z.string().max(10_000).optional(),
    decisions: z
      .array(z.object({ title: z.string().min(1).max(300), why: z.string().max(1_000) }))
      .max(20)
      .optional(),
    question: z.string().max(5_000).optional(),
    options: z.array(z.string().max(300)).max(10).optional(),
    next: z.string().max(10_000).optional(),
  })
  .refine((report) => report.outcome !== 'question' || report.question?.trim(), {
    message: 'Say what you need to know in question.',
  })
  .refine((report) => report.outcome !== 'continue' || report.next?.trim(), {
    message: 'Say where a fresh session goes on in next.',
  });

const decisionSchema = z.object({
  title: z.string().trim().min(1).max(300),
  why: z.string().max(2_000),
});

type Answer = {
  status: number;
  payload: { ok: boolean; text?: string; data?: unknown; error?: string };
};

const ok = (words: string): Answer => ({ status: 200, payload: { ok: true, text: words } });
const refuse = (error: string, status = 200): Answer => ({ status, payload: { ok: false, error } });

/** Answers a tool call of a team's session. */
export async function handleTeamMcp(
  driver: Pick<OrchestratorDriver, 'sessionFor' | 'reportPath' | 'logDecision'>,
  body: Record<string, unknown>,
): Promise<Answer> {
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) return refuse('The request was not understood.', 400);
  const { sessionId, tool, args } = parsed.data;
  const found = driver.sessionFor(sessionId);
  if (!found) return refuse('This session is not working on a task of a team right now.');
  const { run, task } = found;

  switch (tool) {
    case 'report_turn': {
      const report = reportSchema.safeParse(args);
      if (!report.success) return refuse(report.error.issues[0]?.message ?? 'That did not work.');
      const path = driver.reportPath(sessionId);
      if (!path) return refuse('The folder of this task is gone.');
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, renderReport(report.data), 'utf8');
      return ok('The report is written. Stop now; Runova takes it from here.');
    }
    case 'log_decision': {
      const decision = decisionSchema.safeParse(args);
      if (!decision.success) return refuse('Give the choice a title, and say why.');
      driver.logDecision(sessionId, decision.data.title, decision.data.why);
      return ok('It is in the log.');
    }
    case 'team_status':
      return {
        status: 200,
        payload: {
          ok: true,
          data: {
            task: { id: task.id, title: task.title, stage: task.stage },
            areas: task.assignment?.areas ?? [],
            others: run.tasks
              .filter((other) => other.id !== task.id && isTaskActive(other))
              .map((other) => ({
                id: other.id,
                title: other.title,
                stage: other.stage,
                areas: other.assignment?.areas ?? [],
              })),
          },
        },
      };
    default:
      return refuse('There is no such tool.');
  }
}
