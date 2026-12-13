import type { ReviewVerdict } from './decision.js';
import { REPORT_FILE } from './report.js';

/** What Runova types into an agent's session between its turns. */

const REPORT_AGAIN = `When you are finished, write ${REPORT_FILE} again as the brief describes, and stop.`;

/** Test output in a message, cut from the front: the failures are at the end. */
const OUTPUT_LIMIT = 6_000;

function output(detail: string): string {
  const text = detail.trim();
  if (!text) return '';
  const cut = text.length > OUTPUT_LIMIT ? `...\n${text.slice(-OUTPUT_LIMIT)}` : text;
  return `\n\nThe end of its output:\n\n${cut}`;
}

/** The tests stage is over. Null detail: nothing was run, because there is no test command. */
export function testsSeenFailingMessage(detail: string | null): string {
  const seen =
    detail === null
      ? 'The tests are in place.'
      : 'Runova ran the tests and saw them fail, as they should.';
  return `${seen} Now write the code that makes them pass. Do not weaken or remove a test to get there. ${REPORT_AGAIN}`;
}

export function testsNotRedMessage(): string {
  return `Runova ran the tests and they all pass, although nothing is built yet. A test that can not fail proves nothing. Make the new tests check behavior that does not exist yet, so they fail for the right reason, and write no production code. ${REPORT_AGAIN}`;
}

export function testsFailedMessage(detail: string): string {
  return `Runova ran the tests and they do not all pass. Find the cause and fix it. ${REPORT_AGAIN}${output(detail)}`;
}

export function reviewMessage(reviewer: string, verdict: ReviewVerdict): string {
  const notes = verdict.notes.map((item) => {
    const where = item.file ? `${item.file}${item.line ? `:${item.line}` : ''}: ` : '';
    return `- ${where}${item.note}`;
  });
  return [
    `${reviewer} reviewed your change and wants it changed. ${verdict.summary}`.trim(),
    ...notes,
    '',
    `Work through every point. When you think a point is wrong, leave the code and say why under Decisions. ${REPORT_AGAIN}`,
  ].join('\n');
}

export function answerMessage(question: string, answer: string): string {
  return `You asked: ${question}\n\nThe answer: ${answer}\n\nCarry on with that. ${REPORT_AGAIN}`;
}

export function correctionMessage(question: string, answer: string): string {
  return `The answer you got earlier has changed. You asked: ${question}\n\nThe answer is now: ${answer}\n\nChange what you built on the old answer. ${REPORT_AGAIN}`;
}

export function conflictMessage(files: readonly string[]): string {
  return [
    'Other work was merged while you built this, and the two touch the same lines. The merge is in your folder with conflict markers in:',
    ...files.map((file) => `- ${file}`),
    '',
    `Resolve them so both changes keep working, leave no conflict markers, and run the tests. Do not commit. ${REPORT_AGAIN}`,
  ].join('\n');
}

export const REMINDER_MESSAGE = `You stopped without a report. If an error cut you off in the middle of the work, carry on with it first. Then write ${REPORT_FILE} as the brief describes, with the outcome that fits: tests-ready, done, question, continue or blocked. Then stop.`;
