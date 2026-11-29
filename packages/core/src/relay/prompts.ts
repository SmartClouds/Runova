import {
  formatTokenCount,
  guideRelPath,
  handoffRelPath,
  taskRelPath,
  tasksFolderRelPath,
} from './format.js';
import { TIGHT_ESTIMATE_SHARE } from './graph.js';
import { PLANNER_QUESTIONS_PER_ROUND, type PlannerAnswer } from './proposal.js';
import type { RelayTaskStatus } from './types.js';

export interface LegPromptInput {
  task: { id: string; title: string; file: string };
  docsFolder: string;
  legNo: number;
  continuation: boolean;
  budget: number;
  /** Direct dependencies only: their handoffs are worth reading, the rest of the chain is not. */
  dependsOn: string[];
  commitPerTask: boolean;
  /** The Runova relay MCP server is available to this session. */
  mcp: boolean;
  planFirst: boolean;
  /** The relay runs past the budget: the session is never asked to hand off for its context. */
  runPastBudget?: boolean;
  /** The project has a PLAN.md, which every session reads first (E121). */
  hasPlan?: boolean;
  /** Earlier tasks left decisions or workarounds this session should know about. */
  hasRecords?: boolean;
  /**
   * A redo that keeps what the earlier attempt learned: the project-relative path of that
   * attempt's archive. Null or absent when the task starts from its spec alone.
   */
  previousAttempt?: string | null;
}

/**
 * Claude Code gets the leg prompt as a command-line argument, and Windows PowerShell 5.1 splits
 * the arguments it hands a native program at any double quote inside them. So the prompt holds
 * none, and a title's own quotes and line breaks are softened.
 */
function commandLineSafe(text: string): string {
  return text
    .replace(/"/g, "'")
    .replace(/\s*[\r\n]+\s*/g, ' ')
    .trim();
}

/**
 * The prompt that starts one session on one task. It points at files instead of quoting them, so
 * it stays short (it may travel as a command-line argument) and every session reads the current
 * version of the task and its handoff.
 */
export function buildLegPrompt(input: LegPromptInput): string {
  const { task, docsFolder, legNo } = input;
  const handoff = handoffRelPath(docsFolder, task.id);
  const tasks = tasksFolderRelPath(docsFolder);
  const read = [
    ...(input.hasPlan
      ? [`- ${tasks}/PLAN.md (the plan: its goal, mode and definition of done)`]
      : []),
    `- ${taskRelPath(docsFolder, task.file)} (the task)`,
    `- ${handoff} (its handoff${input.continuation ? ', which says where the last session stopped' : '. When it already records work, build on it from its Next step'})`,
    ...input.dependsOn.map(
      (id) => `- ${handoffRelPath(docsFolder, id)} (handoff of ${id}, which this task builds on)`,
    ),
    ...(input.hasRecords
      ? [
          `- ${tasks}/decisions/ and ${tasks}/workarounds/ (what earlier tasks decided and worked around; open the ones that touch this task)`,
        ]
      : []),
    ...(input.previousAttempt
      ? [
          `- ${input.previousAttempt} (an earlier attempt at this task: learn from its decisions, workarounds and what it ruled out, but build this attempt from the spec)`,
        ]
      : []),
  ];
  const lines = [
    `Runova Relay: task ${task.id} (${commandLineSafe(task.title)}), session ${legNo}.`,
    '',
    `Read ${guideRelPath(docsFolder)} first and follow it. Then read:`,
    ...read,
    '',
  ];
  if (input.continuation) {
    lines.push(
      'An earlier session ran out of context budget. Carry on from the Next step in the handoff and do not redo finished work.',
    );
  }
  if (input.planFirst) {
    lines.push(
      'Start by planning. If anything needs my decision, list it under an Open questions heading in the plan instead of guessing. Leave that heading out when nothing does.',
    );
  }
  lines.push(
    'Work test-first: a failing test for each acceptance criterion, then the code, then a refactor with the tests green.',
    input.runPastBudget
      ? 'This session has no context limit from Runova. Keep going until the task is done or blocked; let the CLI compact its context when it needs to.'
      : `This session may use ${formatTokenCount(input.budget)} tokens of context. When you near it, or Runova says it is reached, finish the current step, write the handoff with outcome: continue and stop.`,
    'Record decisions, workarounds and questions as files, as the guide says under Records you keep.',
    `Before you stop, rewrite ${handoff}: every section, outcome, tests and leg: ${legNo}.`,
  );
  if (input.commitPerTask) {
    lines.push(
      `When the task is done and its tests pass, commit only the files this task changed (never git add -A), with a message that starts with ${task.id}:.`,
    );
  }
  if (input.mcp) lines.push('Call the runova_relay finish_leg tool as your very last action.');
  lines.push('Do not edit the task file itself; Runova keeps its status.');
  return lines.join('\n');
}

/** The JSON a planner answers with. Both decomposing and revising use it. */
export const RELAY_PROPOSAL_SHAPE = `{
  "summary": "one or two sentences on what you planned",
  "add": [
    {
      "id": "T014",
      "title": "Short imperative title",
      "epic": "E01 or null",
      "depends": ["T013"],
      "estimate": 90000,
      "specs": ["docs/epics/01-example.md"],
      "goal": "What the task achieves",
      "scope": "What it touches and what it leaves alone",
      "acceptance": ["One checkable criterion per entry"],
      "testPlan": "The tests that prove it"
    }
  ],
  "change": [{ "id": "T004", "title": "Only the fields that change" }],
  "split": [{ "id": "T005", "into": [{ "id": "T015", "title": "First part" }] }],
  "remove": [{ "id": "T009", "reason": "Why it is no longer needed" }]
}`;

function sizingRules(budget: number, keepRolling = false): string {
  const ceiling = formatTokenCount(Math.round(budget * TIGHT_ESTIMATE_SHARE));
  if (keepRolling) {
    return `Every task runs in fresh AI coding sessions of up to ${formatTokenCount(budget)} tokens of context each. A task that needs more carries on in a new session from its handoff, so a task may be bigger than one session. Give each task an "estimate" of the context it needs in tokens (everything it reads: the task, the specs and code it opens, and the output of its commands and tests). Aim for ${ceiling} or less, but keep a piece of work whole when splitting it would leave a part that can not be tested on its own. Every task must end with something that can be tested.`;
  }
  return `Every task runs in its own fresh AI coding session that may use at most ${formatTokenCount(budget)} tokens of context. That covers everything the session reads: the task, the specs and code it opens, and the output of the commands and tests it runs. Give each task an "estimate" of that context in tokens and keep it at or under ${ceiling}. Split anything larger. Every task must end with something that can be tested.`;
}

export interface DecomposeInput {
  projectName: string;
  request: string;
  docsFolder: string;
  budget: number;
  /** A task may be bigger than one session: it rolls on to fresh sessions until it is done. */
  keepRolling?: boolean;
  firstId: string;
  existing: { id: string; title: string; status: RelayTaskStatus }[];
  /** What the user answered in earlier question rounds. */
  answers?: PlannerAnswer[];
  /** The user wants the plan now: the planner may not ask anything. */
  noQuestions?: boolean;
}

/** The JSON a planner answers with when it needs the user to settle something before it plans. */
export const PLANNER_CLARIFY_SHAPE = `{
  "clarify": [
    { "question": "What you need the user to decide, and why it changes the plan", "options": ["One answer", "Another answer"] }
  ]
}`;

/**
 * When a planner may ask before it plans (the split dialog), and what it was told already. The
 * answers go in every later round, so a rerun plans with all of them.
 */
function clarifyRules(
  answers: PlannerAnswer[] | undefined,
  noQuestions: boolean | undefined,
  assumptions: string,
): string {
  const lines: string[] = [];
  if (answers && answers.length > 0) {
    lines.push(
      'You asked the user some questions before planning. Their answers:',
      answers.map((entry) => `Q: ${entry.question.trim()}\nA: ${entry.answer.trim()}`).join('\n\n'),
      '',
    );
  }
  if (noQuestions) {
    lines.push(
      `Do not ask the user anything. Where the request is still unclear, choose the most reasonable reading and ${assumptions}.`,
    );
  } else {
    lines.push(
      `${answers && answers.length > 0 ? 'Plan with these answers. Ask again only about something they leave open that would change the plan.' : 'Before you plan, check the request for anything unclear.'} If something would change the plan and the repository does not settle it, do not guess: answer instead with only the JSON below (at most ${PLANNER_QUESTIONS_PER_ROUND} questions, each with the likely answers as "options" when there are any), and nothing else. Ask only what you need; if nothing is unclear, plan right away.`,
      '',
      PLANNER_CLARIFY_SHAPE,
    );
  }
  return lines.join('\n');
}

/** Asks a planner to break a request into context-sized tasks. Answered as JSON, nothing written. */
export function buildDecomposeRequest(input: DecomposeInput): string {
  const board =
    input.existing.length > 0
      ? input.existing.map((task) => `- ${task.id} ${task.title} (${task.status})`).join('\n')
      : '- none yet';
  return `You are planning work for the project "${input.projectName}". Look at the repository to understand it, but do not change any file.

Break the request below into tasks for Runova Relay, which runs them one after another.

${sizingRules(input.budget, input.keepRolling)}

Number the new tasks from ${input.firstId} upward, in the order they should run. Use "depends" for tasks that must be done first, including tasks already on the board. Link the docs a task implements under "specs" (paths relative to the repository; the task files live in ${tasksFolderRelPath(input.docsFolder)}/).

Tasks already on the board:
${board}

The request:
"""
${input.request.trim()}
"""

${clarifyRules(input.answers, input.noQuestions, 'say which reading you chose in the summary')}

${input.noQuestions ? 'Answer' : 'When you plan, answer'} with only the JSON below, filling in "add" and leaving the other lists empty. No prose before or after it.

${RELAY_PROPOSAL_SHAPE}`;
}

/** The JSON a plan-mode planner answers with: the plan, its milestones, risks, questions and parts. */
export const PLAN_PROPOSAL_SHAPE = `{
  "summary": "one or two sentences on how you broke the job up",
  "plan": {
    "title": "The job in a few words",
    "goal": "What is true when the whole job is done",
    "definitionOfDone": ["A check that holds for every part, such as: tests pass"],
    "outOfScope": "What this plan leaves out"
  },
  "milestones": [
    {
      "id": "M001",
      "title": "A stage that can be shown to someone",
      "goal": "What it delivers",
      "exitCriteria": ["One checkable criterion per entry"]
    }
  ],
  "risks": [
    { "title": "Short name", "likelihood": "medium", "impact": "high", "risk": "What could go wrong", "mitigation": "What lowers it" }
  ],
  "questions": [{ "title": "Short question", "question": "What the user must decide, with the options" }],
  "add": [
    {
      "id": "T014",
      "title": "Short imperative title",
      "milestone": "M001",
      "priority": "p1",
      "size": "m",
      "depends": ["T013"],
      "specs": ["docs/epics/01-example.md"],
      "goal": "What the part achieves",
      "context": "What a newcomer needs to know first",
      "approach": "How to build it, and why this way",
      "interfaces": "The files, modules, APIs and data it touches or adds",
      "scope": "What it covers",
      "outOfScope": "What it leaves for other parts",
      "acceptance": ["One checkable criterion per entry"],
      "testPlan": "The tests that prove it",
      "risks": "What could go wrong in this part"
    }
  ],
  "change": [],
  "split": [],
  "remove": []
}`;

export interface PlanRequestInput {
  projectName: string;
  request: string;
  docsFolder: string;
  firstId: string;
  existing: { id: string; title: string; status: RelayTaskStatus }[];
  /** Milestones the project already has, so new parts can join them. */
  milestones: { id: string; title: string }[];
  /** What the user answered in earlier question rounds. */
  answers?: PlannerAnswer[];
  /** The user wants the plan now: the planner may not ask anything. */
  noQuestions?: boolean;
}

/**
 * Plan mode (E121): asks a planner to break a big job into parts that each can be built, reviewed
 * and tested on their own, with a full spec per part, and no context budget at all. Each part can
 * then run now or later, with any agent, from its spec alone.
 */
export function buildPlanRequest(input: PlanRequestInput): string {
  const board =
    input.existing.length > 0
      ? input.existing.map((task) => `- ${task.id} ${task.title} (${task.status})`).join('\n')
      : '- none yet';
  const milestones =
    input.milestones.length > 0
      ? input.milestones.map((milestone) => `- ${milestone.id} ${milestone.title}`).join('\n')
      : '- none yet';
  return `You are the project manager for "${input.projectName}". Look at the repository to understand it, but do not change any file.

Break the job below into parts. Each part is one piece of work that can be built, reviewed and tested on its own, and that someone (a person or any AI agent) can pick up later from its spec alone, without this conversation. Size parts by what they deliver, not by any context or token limit: a part is as big as it needs to be, and no bigger than one reviewable change.

For every part, write a spec that a newcomer can follow: its goal, the context they need, the approach and why, the files and interfaces it touches, what is in and out of scope, acceptance criteria that can each be checked, the tests that prove it, and its risks. Give it a priority (p0 most urgent to p3) and a size (xs, s, m, l or xl).

Group the parts into milestones, each a stage that can be shown to someone. List the risks to the plan, and the questions only the user can answer (do not guess the answers). Write the plan's goal, its definition of done (checks every part must pass) and what is out of scope.

Number new parts from ${input.firstId} upward, in the order they should be built, and new milestones from M001 or after the ones below. Use "depends" for parts that must be done first, including parts already on the board. Link the docs a part implements under "specs" (paths relative to the repository; the files live in ${tasksFolderRelPath(input.docsFolder)}/).

Parts already on the board:
${board}

Milestones already in the plan:
${milestones}

The job:
"""
${input.request.trim()}
"""

${clarifyRules(input.answers, input.noQuestions, 'add what you assumed to the questions in the plan, so the user can check it')}

${input.noQuestions ? 'Answer' : 'When you plan, answer'} with only the JSON below, filling in every list that applies. No prose before or after it.

${PLAN_PROPOSAL_SHAPE}`;
}

export interface ReviseInput {
  projectName: string;
  docsFolder: string;
  budget: number;
  keepRolling?: boolean;
  firstId: string;
  tasks: {
    id: string;
    title: string;
    status: RelayTaskStatus;
    depends: string[];
    estimate: number | null;
  }[];
  note?: string;
}

/**
 * Asks a planner to bring the tasks back in line with the project's docs (the SDD source). It may
 * add, change, split and remove tasks, but never touch one that is done.
 */
export function buildReviseRequest(input: ReviseInput): string {
  const board = input.tasks
    .map((task) => {
      const depends = task.depends.length > 0 ? ` depends ${task.depends.join(', ')}` : '';
      const estimate =
        task.estimate !== null ? `, estimate ${formatTokenCount(task.estimate)}` : '';
      return `- ${task.id} ${task.title} [${task.status}]${depends}${estimate}`;
    })
    .join('\n');
  const note = input.note?.trim()
    ? `\nWhat the user wants changed:\n"""\n${input.note.trim()}\n"""\n`
    : '';
  return `You are revising the task plan of the project "${input.projectName}". Read the docs in ${input.docsFolder}/ (the specs are the source of truth) and the task files in ${tasksFolderRelPath(input.docsFolder)}/, and look at the code where it helps. Do not change any file.

Compare the tasks with the docs and propose what should change so the tasks deliver exactly what the docs describe:
- add tasks for work the docs ask for that no task covers;
- change tasks whose text no longer matches the docs;
- split tasks that are too big for one session;
- remove tasks the docs no longer need.

${sizingRules(input.budget, input.keepRolling)}

Rules:
- Never change, split or remove a task that is done.
- Keep the ids of the tasks you change. Number new tasks, including the parts of a split, from ${input.firstId} upward.
- In "change", give only the fields that change.
- When nothing needs to change, answer with empty lists.

The board now:
${board}
${note}
Answer with only the JSON below. No prose before or after it.

${RELAY_PROPOSAL_SHAPE}`;
}

/** The proposal shape for catching up: new tasks may be finished, and may carry a handoff. */
export const CATCH_UP_PROPOSAL_SHAPE = `{
  "summary": "two or three sentences: where the project stands and what is left",
  "add": [
    {
      "id": "T001",
      "title": "Short imperative title",
      "status": "done or todo",
      "epic": "E01 or null",
      "depends": [],
      "estimate": 90000,
      "specs": ["docs/epics/01-example.md"],
      "goal": "What the task achieves",
      "scope": "What it touches and what it leaves alone",
      "acceptance": ["One checkable criterion per entry"],
      "testPlan": "The tests that prove it",
      "handoff": {
        "done": "What already exists and works, with the files and tests that show it",
        "decisions": "Choices already made in the code that later work must respect",
        "rejected": "Approaches the history shows were dropped, or None.",
        "next": "For unfinished work, the exact next action"
      }
    }
  ],
  "change": [{ "id": "T004", "status": "done", "handoff": { "done": "..." } }],
  "split": [],
  "remove": []
}`;

export interface CatchUpInput {
  projectName: string;
  docsFolder: string;
  budget: number;
  keepRolling?: boolean;
  firstId: string;
  tasks: ReviseInput['tasks'];
  /** Put finished work on the board as done tasks. */
  recordDone: boolean;
  note?: string;
}

/**
 * Asks a planner to work out where a project already under way stands, from its code, docs and
 * history, and to turn what is left into Relay tasks. Half-done work gets a handoff that says
 * where it stands, so its first session carries on instead of starting over.
 */
export function buildCatchUpRequest(input: CatchUpInput): string {
  const board =
    input.tasks.length > 0
      ? input.tasks
          .map((task) => {
            const depends = task.depends.length > 0 ? ` depends ${task.depends.join(', ')}` : '';
            const estimate =
              task.estimate !== null ? `, estimate ${formatTokenCount(task.estimate)}` : '';
            return `- ${task.id} ${task.title} [${task.status}]${depends}${estimate}`;
          })
          .join('\n')
      : '- none yet';
  const finished = input.recordDone
    ? `- Finished work: add a few tasks with "status": "done", one per finished feature or epic (not one per commit), so the board shows the progress and later tasks can depend on them. Give each a "handoff" whose "done" says where the work lives and which tests cover it, and whose "decisions" holds what later tasks must respect.`
    : `- Finished work: do not add tasks for finished work. Mention what later tasks build on in their own "handoff" instead.`;
  const note = input.note?.trim()
    ? `\nWhat the user says about the project:\n"""\n${input.note.trim()}\n"""\n`
    : '';
  return `You are taking over the project "${input.projectName}", which is already under way, so that Runova Relay can finish it. Do not change any file.

Work out where the project stands:
- what it is meant to deliver: read the README and every plan you find, such as the docs in ${input.docsFolder}/, a roadmap, a backlog, epics, a delivery status or TODO notes;
- what is already built: read the code and its tests, and the git history (git log) if you can run it;
- what is half done and what is not started.

Then plan the rest as tasks that Runova Relay runs one after another.

${sizingRules(input.budget, input.keepRolling)}

How to record what you find:
${finished}
- Half done work: a task with "status": "todo" whose "handoff" has "done" (what exists and works now, with the files) and "next" (the exact next action), so its first session carries on instead of starting over.
- Work not started: tasks with "status": "todo" and no handoff.
- Plan only what the plans and the code point at. When they disagree, follow the code for what is done and the plans for what is left, and say so in "summary".

Rules for the tasks already on the board:
- Never change, split or remove a task that is done.
- When the code shows a board task is finished, list it under "change" with "status": "done" and a "handoff".
- Change or split board tasks that no longer match the plans, keeping their ids.
- Number new tasks from ${input.firstId} upward, in the order they should run. Use "depends" for tasks that must be done first.

The board now:
${board}
${note}
Answer with only the JSON below. No prose before or after it.

${CATCH_UP_PROPOSAL_SHAPE}`;
}

/**
 * The part of a Blueprint prompt that asks for Relay task files in place of a backlog. Runova
 * writes the guide into the project before the prompt runs.
 */
export function blueprintRelaySection(
  docsFolder: string,
  budget: number,
  keepRolling = false,
  mode: 'fit' | 'plan' = 'fit',
): string {
  const tasks = `${tasksFolderRelPath(docsFolder)}/`;
  if (mode === 'plan') {
    return `Write the backlog as task files in \`${tasks}\`; there is no separate backlog file. Each task is one part of the plan that can be built, reviewed and tested on its own, sized by what it delivers. There is no context budget: a part can run now or later, with any AI agent, from its spec alone.

Runova has put the format in \`${guideRelPath(docsFolder)}\`. Read it and follow it exactly:
- one file per task, named like \`T001-short-slug.md\`, numbered in delivery order from T001;
- YAML front matter with \`id\`, \`title\`, \`status: todo\`, \`epic\`, \`order\`, \`depends\`, \`priority\` (p0 to p3), \`size\` (xs, s, m, l or xl), \`milestone\` and \`specs\`, and no estimate or budget;
- the sections Goal, Context, Approach, Interfaces and files, Scope, Out of scope, Acceptance criteria (one checkbox each), Test plan and Risks, written so a newcomer can build the part without asking;
- \`depends\` lists only the tasks that must be done first, \`milestone\` names the milestone file it belongs to, and \`specs\` links the epic.

Link each epic to its task files. Do not write any handoff or journal files; each session writes its own handoff and Runova keeps the journals.`;
  }
  const ceiling = formatTokenCount(Math.round(budget * TIGHT_ESTIMATE_SHARE));
  const sessions = keepRolling
    ? `each in fresh AI coding sessions of up to ${formatTokenCount(budget)} tokens of context. A task that needs more carries on in a new session from its handoff, so keep a piece of work whole rather than split it into parts that can not be tested on their own.`
    : `each in a fresh AI coding session that may use at most ${formatTokenCount(budget)} tokens of context, so every task must be small enough to finish within that budget.`;
  const sizing = keepRolling
    ? `an \`estimate\` of the context the task needs (the task, the specs and code it reads, and the output of the tests it runs), aiming for ${ceiling} or less, so every task ends with something testable;`
    : `an \`estimate\` of the context one session needs (the task, the specs and code it reads, and the output of the tests it runs), at or under ${ceiling}. Split any task that would need more, so every task ends with something testable;`;
  return `Write the backlog as task files in \`${tasks}\`; there is no separate backlog file. Runova runs them one after another, ${sessions}

Runova has put the format in \`${guideRelPath(docsFolder)}\`. Read it and follow it exactly:
- one file per task, named like \`T001-short-slug.md\`, numbered in delivery order from T001;
- YAML front matter with \`id\`, \`title\`, \`status: todo\`, \`epic\`, \`order\`, \`depends\`, \`estimate\`, \`budget: ${budget}\` and \`specs\`;
- the sections Goal, Scope, Acceptance criteria (one checkbox each) and Test plan;
- ${sizing}
- \`depends\` lists only the tasks that must be done first, and \`specs\` links the epic the task belongs to.

Link each epic to its task files. Do not write any handoff files; each session writes its own.`;
}
