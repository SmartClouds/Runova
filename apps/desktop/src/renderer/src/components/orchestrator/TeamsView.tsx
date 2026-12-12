import { type AgentTeam, DUTY_INFO, describePick, TEAM_PRESETS } from '@runova/core';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { CliLogo } from '@/components/cliLogos';
import { Copy, Pencil, Play, Plus, Trash2 } from '@/components/icons';
import { GLASS_CARD, LoadFailure, SECTION_HEADING } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { queryKeys } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { confirmDialog } from '@/stores/confirmStore';
import { TeamEditor } from './TeamEditor';
import { failed, useTeams } from './useOrchestrator';

/** The user's teams, and the ones Runova comes with to start from. */

/** A copy under an id of its own. The name says it is a copy where the user already has one. */
export function copyTeam(team: AgentTeam, saved: readonly AgentTeam[]): AgentTeam {
  const names = new Set(saved.map((item) => item.name.toLowerCase()));
  let name = team.name;
  for (let no = 2; names.has(name.toLowerCase()); no += 1) name = `${team.name} ${no}`;
  return { ...structuredClone(team), id: `team-${crypto.randomUUID()}`, name };
}

function Agent({
  cliId,
  name,
  role,
  pick,
  lead = false,
}: {
  cliId: string;
  name: string;
  role: string;
  pick: string;
  lead?: boolean;
}): React.JSX.Element {
  return (
    <li className="flex items-center gap-2.5">
      <span
        className={cn(
          'flex h-7 w-7 shrink-0 items-center justify-center rounded-full',
          lead ? 'bg-primary/12' : 'bg-foreground/[0.06]',
        )}
      >
        <CliLogo cliId={cliId} className="h-3.5 w-3.5" />
      </span>
      <span className="min-w-0 text-[12px] leading-tight">
        <span className="block truncate font-medium">
          {name}
          <span className="font-normal text-muted-foreground"> {role}</span>
        </span>
        <span className="block truncate text-[11px] text-muted-foreground">{pick}</span>
      </span>
    </li>
  );
}

export function TeamCard({
  team,
  children,
}: {
  team: AgentTeam;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <article aria-label={team.name} className={cn(GLASS_CARD, 'flex flex-col gap-3 p-4')}>
      <div>
        <h3 className="text-[14px] font-semibold">{team.name}</h3>
        {team.description ? (
          <p className="mt-0.5 text-[12px] leading-snug text-muted-foreground">
            {team.description}
          </p>
        ) : null}
      </div>
      <ul className="flex-1 space-y-2">
        <Agent
          lead
          cliId={team.head.cliId}
          name={team.head.name}
          role="leads"
          pick={describePick(team.head)}
        />
        {team.members.map((member) => (
          <Agent
            key={member.id}
            cliId={member.cliId}
            name={member.copies > 1 ? `${member.name} ×${member.copies}` : member.name}
            role={member.duties.map((duty) => DUTY_INFO[duty].label.toLowerCase()).join(', ')}
            pick={describePick(member)}
          />
        ))}
      </ul>
      <div className="flex items-center gap-1.5">{children}</div>
    </article>
  );
}

const GRID = 'grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(min(100%,19rem),1fr))]';

export function TeamsView({ onStart }: { onStart: (team: AgentTeam) => void }): React.JSX.Element {
  const queryClient = useQueryClient();
  const teams = useTeams();
  const [editing, setEditing] = useState<AgentTeam | null>(null);
  const [saving, setSaving] = useState(false);
  const saved = teams.data ?? [];

  async function save(team: AgentTeam): Promise<void> {
    setSaving(true);
    try {
      const next = await window.runova.orchestrator.saveTeam(team);
      queryClient.setQueryData(queryKeys.orchestratorTeams, next);
      toast.success('Team saved');
      setEditing(null);
    } catch (error) {
      failed('save the team')(error);
    } finally {
      setSaving(false);
    }
  }

  async function remove(team: AgentTeam): Promise<void> {
    const ok = await confirmDialog({
      title: `Delete ${team.name}?`,
      description: 'Runs it has already done stay in the history.',
      confirmLabel: 'Delete team',
      variant: 'destructive',
    });
    if (!ok) return;
    try {
      const next = await window.runova.orchestrator.removeTeam(team.id);
      queryClient.setQueryData(queryKeys.orchestratorTeams, next);
    } catch (error) {
      failed('delete the team')(error);
    }
  }

  if (editing) {
    return (
      <TeamEditor
        key={editing.id}
        team={editing}
        saving={saving}
        onSave={(team) => void save(team)}
        onCancel={() => setEditing(null)}
      />
    );
  }

  return (
    <div className="space-y-5">
      {teams.isError ? (
        <LoadFailure message="Your teams could not be read." retry={() => void teams.refetch()} />
      ) : teams.isPending ? (
        <div aria-busy="true" className={GRID}>
          <Skeleton className="h-44" />
          <Skeleton className="h-44" />
        </div>
      ) : saved.length > 0 ? (
        <section aria-label="Your teams" className={GRID}>
          {saved.map((team) => (
            <TeamCard key={team.id} team={team}>
              <Button type="button" size="sm" onClick={() => onStart(team)}>
                <Play /> Start
              </Button>
              <Button type="button" size="sm" variant="soft" onClick={() => setEditing(team)}>
                <Pencil /> Edit
              </Button>
              <span className="flex-1" />
              <SimpleTooltip label="Make a copy">
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Copy ${team.name}`}
                  onClick={() => setEditing(copyTeam(team, saved))}
                >
                  <Copy />
                </Button>
              </SimpleTooltip>
              <SimpleTooltip label="Delete">
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Delete ${team.name}`}
                  onClick={() => void remove(team)}
                >
                  <Trash2 />
                </Button>
              </SimpleTooltip>
            </TeamCard>
          ))}
        </section>
      ) : null}

      <section aria-labelledby="team-presets" className="space-y-2.5">
        <h2 id="team-presets" className={SECTION_HEADING}>
          Ready-made teams
        </h2>
        <div className={GRID}>
          {TEAM_PRESETS.map((team) => (
            <TeamCard key={team.id} team={team}>
              <Button type="button" size="sm" variant="soft" onClick={() => onStart(team)}>
                <Play /> Start
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setEditing(copyTeam(team, saved))}
              >
                <Pencil /> Make it yours
              </Button>
            </TeamCard>
          ))}
          <button
            type="button"
            onClick={() =>
              setEditing({
                ...copyTeam(TEAM_PRESETS[0] as AgentTeam, saved),
                name: '',
                description: '',
              })
            }
            className="flex min-h-40 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[calc(var(--radius)+2px)] bg-foreground/[0.02] text-[12.5px] font-medium text-muted-foreground shadow-[inset_0_0_0_1px_hsl(var(--foreground)/0.1)] outline-none transition-colors hover:bg-foreground/[0.05] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
          >
            <Plus aria-hidden className="h-3.5 w-3.5" /> Build your own team
          </button>
        </div>
      </section>
    </div>
  );
}
