import type { EffortLevel } from '../promptBuilder/runRecommendation.js';

/**
 * The orchestrator (E147): a head agent that splits tasks between a team the user put together.
 * The tasks are Relay's own files; these are the shapes of the team and of a run.
 */

/** The parts of a task an agent can take on. The head leads; it is not a duty. */
export const TEAM_DUTIES = ['tests', 'build', 'review'] as const;
export type TeamDuty = (typeof TEAM_DUTIES)[number];

/** What an agent runs on. A null model or effort leaves the CLI to its own default. */
export interface AgentPick {
  cliId: string;
  model: string | null;
  effort: EffortLevel | null;
}

export interface TeamHead extends AgentPick {
  name: string;
  /** What the user wants the head to keep in mind, added to every one of its turns. */
  instructions: string;
}

export interface TeamMember extends AgentPick {
  id: string;
  name: string;
  /** The role in the user's own words, such as "Backend engineer". The agents read it. */
  role: string;
  duties: TeamDuty[];
  instructions: string;
  /** How many of this agent may work at once. */
  copies: number;
}

export interface AgentTeam {
  id: string;
  name: string;
  description: string;
  head: TeamHead;
  members: TeamMember[];
}

/** One agent that can hold one task: a member, or one copy of it. */
export interface TeamSeat extends AgentPick {
  /** `sonnet-builder#2`. */
  id: string;
  memberId: string;
  name: string;
  role: string;
  duties: TeamDuty[];
  instructions: string;
}

/** The seat id the head uses when it reviews a task itself. */
export const HEAD_SEAT = 'head';
