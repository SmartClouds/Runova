#!/usr/bin/env node
// A whole team of Claude Code agents for the orchestrator e2e (e2e/orchestrator.e2e.ts). Run
// headless it is the head or a reviewer and answers with the JSON the prompt asks for. Run in a
// terminal it is a worker: it runs the hooks it is started with, reads its brief, writes real
// tests and real code, leaves the report and sits at its prompt until Runova types the next thing.
//
// The scenario is <project>/.fake-team.json, committed, so every worktree of the team has it too:
//   { "log": "/abs/fake-team.log",          one JSON object per line for everything it does
//     "proposal": { "add": [...] },         what the head makes of a goal
//     "parallel": 2,                        how many tasks the head lets run at once
//     "delay": { "T001": 6000 },            how long a worker builds
//     "ask": { "T001": "Which port?" },     a question a worker has before it builds
//     "answers": { "Which port?": "8080" }, what the head answers; any other goes to the user
//     "options": ["Euros", "Dollars"],      what the user can pick from
//     "reviews": { "T001": ["changes"] } }  verdicts by round, accept once they run out
'use strict';
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const args = process.argv.slice(2);

if (args[0] === '--version') {
  process.stdout.write('9.9.9 (Claude Code)\n');
  process.exit(0);
}

const script = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(process.cwd(), '.fake-team.json'), 'utf8'));
  } catch {
    return {};
  }
})();

function log(entry) {
  if (!script.log) return;
  fs.appendFileSync(script.log, `${JSON.stringify({ at: Date.now(), ...entry })}\n`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------------------------------------
// Headless: the head and the reviewers
// ---------------------------------------------------------------------------------------------

function headAnswer(prompt) {
  const decision = { summary: 'Went through what needs me.' };
  const given = /### Give out these tasks: (.+)/.exec(prompt)?.[1];
  if (given) {
    const max = script.parallel ?? 1;
    decision.summary = 'Sonnet builds everything, and I review.';
    decision.parallel = { max, why: max > 1 ? 'They share no files.' : 'One at a time is safer.' };
    decision.tasks = given.split(', ').map((id) => ({
      id,
      tests: 'builder',
      build: 'builder',
      review: 'head',
      areas: [`src/${id}.cjs`, `tests/${id}.test.cjs`],
      testFirst: true,
      why: `${id} only touches its own files.`,
    }));
  }
  decision.answers = [];
  decision.escalate = [];
  for (const [, id, text] of prompt.matchAll(
    /### (Q\d+): .+ asks about .+\n\n<question>\n([\s\S]*?)\n<\/question>/g,
  )) {
    const answer = script.answers?.[text.trim()];
    if (answer) decision.answers.push({ question: id, answer, why: 'The docs say so.' });
    else {
      decision.escalate.push({
        question: id,
        why: 'Only the user knows.',
        options: script.options ?? [],
      });
    }
  }
  const message = /### The user wrote to you\n\n<message>\n([\s\S]*?)\n<\/message>/.exec(
    prompt,
  )?.[1];
  if (message) decision.reply = `Understood: ${message.trim()}`;
  return decision;
}

function reviewAnswer(prompt) {
  const id = /## The task (T\d+)/.exec(prompt)?.[1] ?? '';
  const earlier = /## Earlier reviews\n\n([\s\S]*?)\n\n/.exec(prompt)?.[1] ?? '';
  const round = earlier ? earlier.split('\n').length : 0;
  const verdict = script.reviews?.[id]?.[round] ?? 'accept';
  return verdict === 'accept'
    ? { verdict, summary: 'It does what it should.', notes: [] }
    : {
        verdict,
        summary: 'An empty cart breaks it.',
        notes: [{ file: `src/${id}.cjs`, line: 1, note: 'Say what happens with an empty cart.' }],
      };
}

function headless(prompt) {
  let kind = 'other';
  let answer = null;
  if (/agents will do the tasks\./.test(prompt)) {
    kind = 'breakdown';
    answer = script.proposal;
  } else if (/the head of a team of AI coding agents/.test(prompt)) {
    kind = 'head';
    answer = headAnswer(prompt);
  } else if (/reviewing a change another agent made/.test(prompt)) {
    kind = 'review';
    answer = reviewAnswer(prompt);
  }
  log({ kind, args, answer });
  const text = answer ? JSON.stringify(answer) : 'feat: e2e change';
  if (!args.includes('stream-json')) {
    process.stdout.write(`${text}\n`);
    return;
  }
  const say = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);
  say({
    type: 'assistant',
    message: { content: [{ type: 'text', text: 'Reading the project.' }] },
  });
  say({ type: 'result', subtype: 'success', result: text });
}

// ---------------------------------------------------------------------------------------------
// In a terminal: a worker
// ---------------------------------------------------------------------------------------------

const optionOf = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
const prompt = args.at(-1) ?? '';
const taskId = /task (T\d+)/.exec(prompt)?.[1] ?? null;
const seat = /You are (.+?)\. Read /.exec(prompt)?.[1] ?? null;
const brief = /Read (\S+) first/.exec(prompt)?.[1] ?? '';
const sessionId = `fake-${process.pid}-${Date.now()}`;

let hooks = {};
try {
  hooks = JSON.parse(fs.readFileSync(optionOf('--settings'), 'utf8')).hooks ?? {};
} catch {
  // A start without hooks: Runova then goes by how quiet the terminal is.
}

function runHooks(event, extra = {}) {
  for (const group of Array.isArray(hooks[event]) ? hooks[event] : []) {
    if (
      group.matcher &&
      extra.tool_name &&
      !new RegExp(`^(${group.matcher})$`).test(extra.tool_name)
    ) {
      continue;
    }
    for (const hook of group.hooks ?? []) {
      if (hook.type !== 'command') continue;
      const result = spawnSync(hook.command, {
        shell: true,
        input: JSON.stringify({
          session_id: sessionId,
          transcript_path: '',
          cwd: process.cwd(),
          permission_mode: optionOf('--permission-mode') ?? 'default',
          hook_event_name: event,
          ...extra,
        }),
        encoding: 'utf8',
        timeout: (hook.timeout ?? 60) * 1000,
        windowsHide: true,
      });
      if (result.status !== 0) log({ kind: 'hook-error', event, stderr: result.stderr });
    }
  }
}

function write(file, content) {
  const full = path.join(process.cwd(), file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

function report(outcome, summary, extra = []) {
  write(
    path.join(path.dirname(brief), 'report.md'),
    ['---', `outcome: ${outcome}`, `summary: ${summary}`, '---', '', ...extra, ''].join('\n'),
  );
}

let asked = false;
let builds = 0;

async function build() {
  const question = script.ask?.[taskId];
  if (question && !asked) {
    asked = true;
    report('question', 'One thing is not clear.', ['## Question', '', question]);
    return;
  }
  builds += 1;
  log({ kind: 'build-start', taskId, seat, sessionId });
  const until = Date.now() + (script.delay?.[taskId] ?? 0);
  do {
    process.stdout.write(`  Building ${taskId}\r\n`);
    await sleep(400);
  } while (Date.now() < until);
  write(
    `src/${taskId}.cjs`,
    `// Version ${builds}, by ${seat}.\nmodule.exports = { ready: true, version: ${builds} };\n`,
  );
  log({ kind: 'build-end', taskId, seat, sessionId });
  report('done', `${taskId} works.`, [
    '## Decisions',
    `- Kept ${taskId} in one file: it is small.`,
  ]);
}

async function turn(text) {
  runHooks('UserPromptSubmit', { prompt: text });
  log({ kind: 'turn', taskId, seat, text });
  const instructions = text === prompt ? fs.readFileSync(brief, 'utf8') : text;
  if (/Write the tests for this task, and only the tests/.test(instructions)) {
    write(
      `tests/${taskId}.test.cjs`,
      `require('node:assert').ok(require('../src/${taskId}.cjs').ready);\n`,
    );
    report('tests-ready', `Wrote a test for ${taskId}.`);
  } else {
    await build();
  }
  runHooks('PostToolUse', { tool_name: 'Write', tool_input: { file_path: 'report.md' } });
  process.stdout.write('\r\nDone.\r\n');
  runHooks('Stop', { stop_hook_active: false });
  process.stdout.write('\r\n> ');
}

async function work() {
  log({ kind: 'launch', args, taskId, seat, cwd: process.cwd() });
  process.stdout.write('Fake Claude Code 9.9.9\r\n');
  if (process.stdin.isTTY) process.stdin.setRawMode?.(true);
  process.stdin.setEncoding('utf8');
  let typed = '';
  let timer = null;
  let busy = Promise.resolve();
  process.stdin.on('data', (chunk) => {
    typed += chunk;
    clearTimeout(timer);
    // Runova pastes a message and presses Enter a moment later. The paste can hold line breaks
    // of its own, so it is over once nothing follows the last one.
    timer = setTimeout(() => {
      if (!/[\r\n]$/.test(typed)) return;
      // biome-ignore lint/suspicious/noControlCharactersInRegex: the marks around a paste
      const text = typed.replace(/\x1b\[20[01]~/g, '').trim();
      typed = '';
      if (text) busy = busy.then(() => turn(text));
    }, 400);
  });
  runHooks('SessionStart', { source: 'startup' });
  if (taskId) busy = busy.then(() => turn(prompt));
}

if (args.includes('-p')) {
  let input = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    input += chunk;
  });
  process.stdin.on('end', () => headless(input));
} else {
  void work();
}
