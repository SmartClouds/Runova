import { bodySection } from '../relay/plan.js';

/**
 * How a worker ends a turn: a small Markdown file in the folder it works in. A file works for every
 * CLI, and Runova deletes the last one before each turn, so a report that is there is a new one.
 */

export const TEAM_FOLDER = '.runova/orchestrator';
export const REPORT_FILE = `${TEAM_FOLDER}/report.md`;
export const BRIEF_FILE = `${TEAM_FOLDER}/brief.md`;
export const DIFF_FILE = `${TEAM_FOLDER}/change.diff`;

export const REPORT_OUTCOMES = ['tests-ready', 'done', 'question', 'continue', 'blocked'] as const;
export type ReportOutcome = (typeof REPORT_OUTCOMES)[number];

export interface WorkerReport {
  outcome: ReportOutcome;
  summary: string;
  question: string;
  options: string[];
  decisions: { title: string; why: string }[];
  /** Everything below the front matter, handed to the next session when the work carries on. */
  body: string;
}

/** A report is a page, not a log. Longer ones are cut. */
export const REPORT_LIMIT = 20_000;

export const REPORT_TEMPLATE = `---
outcome:
summary: One line on what this turn did.
---

## What I did

## Decisions
- What you chose: why

## Question

## Next step
`;

function listItems(text: string): string[] {
  return text
    .split('\n')
    .map((line) => /^\s*(?:[-*+]|\d+[.)])\s+(.+)$/.exec(line)?.[1]?.trim() ?? '')
    .filter((item) => item && !/^(?:none|n\/a)\.?$/i.test(item));
}

function decisionsFrom(text: string): WorkerReport['decisions'] {
  return listItems(text).map((item) => {
    const at = item.indexOf(': ');
    return at === -1
      ? { title: item, why: '' }
      : { title: item.slice(0, at).trim(), why: item.slice(at + 2).trim() };
  });
}

function questionFrom(text: string): { question: string; options: string[] } {
  const at = text.search(/^\s*options\s*:\s*$/im);
  if (at === -1) return { question: text.trim(), options: [] };
  return { question: text.slice(0, at).trim(), options: listItems(text.slice(at)) };
}

/**
 * The header's `key: value` lines, read one by one. It is not parsed as YAML on purpose: agents
 * write summaries like `Fixed: the parser`, which YAML refuses, and the report would be lost.
 */
function header(content: string): { fields: Record<string, string>; body: string } {
  const lines = content
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trimStart()
    .split('\n');
  const close = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
  if (lines[0]?.trim() !== '---' || close === -1) return { fields: {}, body: content };
  const fields: Record<string, string> = {};
  for (const line of lines.slice(1, close)) {
    const match = /^\s*([A-Za-z]+)\s*:\s*(.*)$/.exec(line);
    if (match) fields[match[1].toLowerCase()] = match[2].trim().replace(/^(["'])(.*)\1$/, '$2');
  }
  return { fields, body: lines.slice(close + 1).join('\n') };
}

/** Reads a report, or null when it has no outcome Runova knows. */
export function parseReport(content: string): WorkerReport | null {
  const { fields, body: rest } = header(content);
  const word = (fields.outcome ?? '').toLowerCase().replace(/[\s_]+/g, '-');
  const outcome = REPORT_OUTCOMES.find((item) => item === word);
  if (!outcome) return null;
  const body = rest.trim().slice(0, REPORT_LIMIT);
  const summary = (fields.summary ?? '').slice(0, 500);
  const { question, options } = questionFrom(bodySection(body, 'Question'));
  return {
    outcome,
    summary,
    question: outcome === 'question' ? question || summary : question,
    options,
    decisions: decisionsFrom(bodySection(body, 'Decisions')),
    body,
  };
}
