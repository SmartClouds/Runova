import { cliLaunchOptions } from '../cli/launchDefaults.js';
import { getCliDefinition } from '../cli/registry.js';
import { CLAUDE_MODELS } from '../models/catalog.js';
import { EFFORT_LABELS } from '../promptBuilder/runRecommendation.js';
import {
  type AgentPick,
  type AgentTeam,
  HEAD_SEAT,
  TEAM_DUTIES,
  type TeamDuty,
  type TeamMember,
  type TeamSeat,
} from './types.js';

export const MAX_COPIES = 8;
export const MAX_MEMBERS = 12;

/** What each duty is, as the team builder and the prompts word it. */
export const DUTY_INFO: Record<TeamDuty, { label: string; hint: string }> = {
  tests: { label: 'Writes tests', hint: 'Writes the failing tests a task starts from.' },
  build: { label: 'Builds', hint: 'Writes the code that makes the tests pass.' },
  review: { label: 'Reviews', hint: 'Reads the finished change and accepts it or sends it back.' },
};

/** Every agent that can hold a task. A member with several copies numbers them. */
export function teamSeats(team: Pick<AgentTeam, 'members'>): TeamSeat[] {
  return team.members.flatMap((member) =>
    Array.from({ length: Math.max(1, member.copies) }, (_, index) => ({
      id: `${member.id}#${index + 1}`,
      memberId: member.id,
      name: member.copies > 1 ? `${member.name} ${index + 1}` : member.name,
      role: member.role,
      duties: member.duties,
      instructions: member.instructions,
      cliId: member.cliId,
      model: member.model,
      effort: member.effort,
    })),
  );
}

export function findSeat(team: AgentTeam, seatId: string): TeamSeat | null {
  if (seatId === HEAD_SEAT) {
    const { head } = team;
    return {
      id: HEAD_SEAT,
      memberId: HEAD_SEAT,
      name: head.name,
      role: 'Head',
      duties: ['review'],
      instructions: head.instructions,
      cliId: head.cliId,
      model: head.model,
      effort: head.effort,
    };
  }
  return teamSeats(team).find((seat) => seat.id === seatId) ?? null;
}

/** What stops a team from running, in words for the user. Empty when it is ready. */
export function teamProblems(team: AgentTeam): string[] {
  const problems: string[] = [];
  if (!team.name.trim()) problems.push('Give the team a name.');
  if (team.members.some((member) => !member.name.trim())) {
    problems.push('Every agent needs a name.');
  }
  if (!team.members.some((member) => member.duties.includes('build'))) {
    problems.push('The team needs an agent that builds.');
  }
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const member of team.members) {
    const name = member.name.trim();
    if (ids.has(member.id)) problems.push(`Two agents share the id ${member.id}.`);
    ids.add(member.id);
    const key = name.toLowerCase();
    if (name && names.has(key)) {
      problems.push(`Two agents are called ${name}. Give each its own name.`);
    }
    names.add(key);
    if (name && member.duties.length === 0) {
      problems.push(`${name} has nothing to do. Pick at least one duty.`);
    }
  }
  return problems;
}

/** The team as it is saved: text trimmed, duties in order and known, copies in range. */
export function normalizeTeam(team: AgentTeam): AgentTeam {
  return {
    ...team,
    name: team.name.trim(),
    description: team.description.trim(),
    head: {
      ...team.head,
      name: team.head.name.trim() || 'Head',
      instructions: team.head.instructions.trim(),
    },
    members: team.members.slice(0, MAX_MEMBERS).map((member) => ({
      ...member,
      name: member.name.trim(),
      role: member.role.trim(),
      instructions: member.instructions.trim(),
      duties: TEAM_DUTIES.filter((duty) => member.duties.includes(duty)),
      copies: Math.min(MAX_COPIES, Math.max(1, Math.round(member.copies) || 1)),
    })),
  };
}

/** "Claude Code, Opus 5.5, High", for a card, a log entry or a prompt. */
export function describePick(pick: AgentPick): string {
  const cli = (getCliDefinition(pick.cliId)?.name ?? pick.cliId).replace(/ CLI$/, '');
  const model = pick.model
    ? (cliLaunchOptions(pick.cliId)?.models.find((option) => option.value === pick.model)?.label ??
      pick.model)
    : null;
  return [cli, model, pick.effort ? EFFORT_LABELS[pick.effort] : null].filter(Boolean).join(', ');
}

const claude = (
  model: keyof typeof CLAUDE_MODELS,
  effort: AgentPick['effort'] = null,
): AgentPick => ({ cliId: 'claude-code', model: CLAUDE_MODELS[model].cliArg, effort });

const member = (
  id: string,
  name: string,
  role: string,
  duties: TeamDuty[],
  pick: AgentPick,
  copies = 1,
): TeamMember => ({ id, name, role, duties, instructions: '', copies, ...pick });

/** Teams to start from. The ids are fixed, so a saved copy can tell where it came from. */
export const TEAM_PRESETS: readonly AgentTeam[] = [
  {
    id: 'preset-lead-and-builders',
    name: 'Opus leads, Sonnet builds',
    description: 'Opus plans, answers questions and reviews. Two Sonnets write tests and code.',
    head: { name: 'Opus', instructions: '', ...claude('opus', 'high') },
    members: [
      member('builder', 'Sonnet', 'Builder', ['tests', 'build'], claude('sonnet', 'medium'), 2),
    ],
  },
  {
    id: 'preset-builder-and-reviewer',
    name: 'One builder, one reviewer',
    description: 'A small team for one task at a time, with a second pair of eyes on each.',
    head: { name: 'Head', instructions: '', ...claude('opus', 'high') },
    members: [
      member('builder', 'Builder', 'Builder', ['tests', 'build'], claude('sonnet', 'high')),
      member('reviewer', 'Reviewer', 'Code reviewer', ['review'], claude('opus', 'medium')),
    ],
  },
  {
    id: 'preset-full-team',
    name: 'Full team',
    description: 'Someone else writes the tests, two agents build side by side, and one reviews.',
    head: { name: 'Head', instructions: '', ...claude('opus', 'high') },
    members: [
      member('tester', 'Tester', 'Test engineer', ['tests'], claude('sonnet', 'high')),
      member('builder', 'Builder', 'Software engineer', ['build'], claude('sonnet', 'medium'), 2),
      member('reviewer', 'Reviewer', 'Code reviewer', ['review'], claude('opus', 'medium')),
    ],
  },
];
