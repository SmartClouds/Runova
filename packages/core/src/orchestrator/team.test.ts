import { describe, expect, it } from 'vitest';
import {
  describePick,
  findSeat,
  MAX_COPIES,
  normalizeTeam,
  TEAM_PRESETS,
  teamProblems,
  teamSeats,
} from './team.js';
import { type AgentTeam, HEAD_SEAT } from './types.js';

function team(patch: Partial<AgentTeam> = {}): AgentTeam {
  return {
    id: 't1',
    name: 'Mine',
    description: '',
    head: { name: 'Lead', cliId: 'claude-code', model: 'opus', effort: 'high', instructions: '' },
    members: [
      {
        id: 'builder',
        name: 'Sonnet',
        role: 'Builder',
        duties: ['tests', 'build'],
        cliId: 'claude-code',
        model: 'sonnet',
        effort: null,
        instructions: '',
        copies: 2,
      },
      {
        id: 'reviewer',
        name: 'Checker',
        role: 'Reviewer',
        duties: ['review'],
        cliId: 'codex-cli',
        model: null,
        effort: null,
        instructions: '',
        copies: 1,
      },
    ],
    ...patch,
  };
}

describe('teamSeats', () => {
  it('gives every copy its own seat and name, and leaves a single one unnumbered', () => {
    expect(teamSeats(team()).map((seat) => [seat.id, seat.name])).toEqual([
      ['builder#1', 'Sonnet 1'],
      ['builder#2', 'Sonnet 2'],
      ['reviewer#1', 'Checker'],
    ]);
  });

  it('finds a seat by id, and the head as the one who reviews itself', () => {
    expect(findSeat(team(), 'builder#2')).toMatchObject({ name: 'Sonnet 2', model: 'sonnet' });
    expect(findSeat(team(), HEAD_SEAT)).toMatchObject({
      name: 'Lead',
      model: 'opus',
      duties: ['review'],
    });
    expect(findSeat(team(), 'builder#9')).toBeNull();
  });
});

describe('teamProblems', () => {
  it('accepts every preset and a team where the head reviews', () => {
    for (const preset of TEAM_PRESETS) expect(teamProblems(preset), preset.name).toEqual([]);
    expect(teamProblems(team({ members: [team().members[0]] }))).toEqual([]);
  });

  it('asks for a name, a builder, a role and at least one duty', () => {
    const [builder, reviewer] = team().members;
    expect(teamProblems(team({ name: ' ' }))).toEqual(['Give the team a name.']);
    expect(teamProblems(team({ members: [reviewer] }))).toEqual([
      'The team needs an agent that builds.',
    ]);
    expect(teamProblems(team({ members: [builder, { ...reviewer, duties: [] }] }))).toEqual([
      'Checker has nothing to do. Pick at least one duty.',
    ]);
    expect(teamProblems(team({ members: [builder, { ...reviewer, name: '' }] }))).toEqual([
      'Every agent needs a name.',
    ]);
  });

  it('refuses two members with the same id or name', () => {
    const [builder, reviewer] = team().members;
    expect(teamProblems(team({ members: [builder, { ...reviewer, name: 'sonnet' }] }))).toEqual([
      'Two agents are called sonnet. Give each its own name.',
    ]);
    expect(teamProblems(team({ members: [builder, { ...reviewer, id: 'builder' }] }))).toEqual([
      'Two agents share the id builder.',
    ]);
  });
});

describe('normalizeTeam', () => {
  it('trims text, clamps copies and drops repeated or unknown duties', () => {
    const [builder] = team().members;
    const clean = normalizeTeam(
      team({
        name: '  Mine ',
        members: [
          {
            ...builder,
            name: ' Sonnet ',
            copies: 99,
            duties: ['build', 'build', 'dance' as never, 'tests'],
          },
        ],
      }),
    );
    expect(clean.name).toBe('Mine');
    expect(clean.members[0]).toMatchObject({
      name: 'Sonnet',
      copies: MAX_COPIES,
      duties: ['tests', 'build'],
    });
    expect(normalizeTeam(team({ members: [{ ...builder, copies: 0 }] })).members[0].copies).toBe(1);
  });
});

describe('describePick', () => {
  it('names the CLI, the model and the effort', () => {
    expect(describePick({ cliId: 'claude-code', model: 'opus', effort: 'high' })).toBe(
      'Claude Code, Opus 5.6, High',
    );
    expect(describePick({ cliId: 'claude-code', model: null, effort: null })).toBe('Claude Code');
    expect(describePick({ cliId: 'made-up', model: 'x1', effort: null })).toBe('made-up, x1');
  });
});
