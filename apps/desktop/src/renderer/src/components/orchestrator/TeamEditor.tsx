import {
  type AgentPick,
  type AgentTeam,
  cliLaunchOptions,
  DUTY_INFO,
  EFFORT_LABELS,
  type EffortLevel,
  getCliDefinition,
  MAX_COPIES,
  MAX_MEMBERS,
  TEAM_DUTIES,
  type TeamDuty,
  type TeamMember,
  teamProblems,
} from '@runova/core';
import { useId, useState } from 'react';
import { CliLogo } from '@/components/cliLogos';
import { Check, ChevronRight, Minus, Plus, Save, Trash2 } from '@/components/icons';
import { GLASS_CARD, Notice } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Combobox, type ComboboxOption } from '@/components/ui/combobox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { SimpleTooltip } from '@/components/ui/tooltip';
import { useAgentChoices } from '@/components/workspace/useAgentChoices';
import { cn } from '@/lib/utils';

/** Building a team: the head on top, and under it a card for every agent that works for it. */

const DEFAULT = '';

const cliName = (cliId: string): string => getCliDefinition(cliId)?.name ?? cliId;

/** What an agent runs on: the CLI, and the model and effort that CLI can be started with. */
export function PickFields({
  pick,
  of,
  wide = false,
  onChange,
}: {
  pick: AgentPick;
  /** Whose it is, for the names of the fields. */
  of: string;
  /** All three next to each other. */
  wide?: boolean;
  onChange: (pick: AgentPick) => void;
}): React.JSX.Element {
  const agents = useAgentChoices(null);
  const launch = cliLaunchOptions(pick.cliId);
  const clis: ComboboxOption[] = agents.installed.map(({ cli }) => ({
    value: cli.id,
    label: cli.name,
    icon: <CliLogo cliId={cli.id} className="h-3.5 w-3.5" />,
  }));
  const known = clis.some((option) => option.value === pick.cliId);
  if (!known) {
    clis.unshift({
      value: pick.cliId,
      label: cliName(pick.cliId),
      icon: <CliLogo cliId={pick.cliId} className="h-3.5 w-3.5" />,
      hint: agents.loading ? undefined : 'not installed',
    });
  }
  const models = launch?.models ?? [];
  const model = models.find((option) => option.value === pick.model);
  const efforts: readonly EffortLevel[] = model?.efforts ?? launch?.efforts ?? [];
  return (
    <div className="space-y-1.5">
      <div
        className={cn(
          'grid gap-1.5',
          wide ? 'grid-cols-3' : 'grid-cols-2 [&>:first-child]:col-span-2',
        )}
      >
        <Combobox
          ariaLabel={`CLI of ${of}`}
          options={clis}
          value={pick.cliId}
          onChange={(cliId) => cliId && onChange({ cliId, model: null, effort: null })}
          className="h-8 text-[12.5px]"
        />
        {models.length > 0 ? (
          <Combobox
            ariaLabel={`Model of ${of}`}
            options={[
              { value: DEFAULT, label: 'Default model' },
              ...models.map((option) => ({ value: option.value, label: option.label })),
            ]}
            value={pick.model ?? DEFAULT}
            allowCustom
            onChange={(value) => {
              const next = models.find((option) => option.value === value);
              const allowed = next?.efforts ?? launch?.efforts ?? [];
              const { effort } = pick;
              onChange({
                ...pick,
                model: value || null,
                effort: effort && allowed.includes(effort) ? effort : null,
              });
            }}
            className="h-8 text-[12.5px]"
          />
        ) : null}
        {efforts.length > 0 ? (
          <Combobox
            ariaLabel={`Effort of ${of}`}
            searchable={false}
            options={[
              { value: DEFAULT, label: 'Default effort' },
              ...efforts.map((level) => ({
                value: level,
                label: `${EFFORT_LABELS[level]} effort`,
              })),
            ]}
            value={pick.effort ?? DEFAULT}
            onChange={(value) => onChange({ ...pick, effort: (value || null) as EffortLevel })}
            className="h-8 text-[12.5px]"
          />
        ) : null}
      </div>
      {!known && !agents.loading ? (
        <p className="text-[11px] text-warning">
          {cliName(pick.cliId)} is not installed on this computer.
        </p>
      ) : null}
    </div>
  );
}

function Instructions({
  of,
  value,
  placeholder,
  onChange,
}: {
  of: string;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
}): React.JSX.Element {
  const [open, setOpen] = useState(value !== '');
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex cursor-pointer items-center gap-1.5 rounded text-[11.5px] font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
      >
        <Plus aria-hidden className="h-2.5 w-2.5" /> Add instructions
      </button>
    );
  }
  return (
    <Textarea
      rows={2}
      aria-label={`Instructions for ${of}`}
      placeholder={placeholder}
      value={value}
      maxLength={8000}
      onChange={(event) => onChange(event.target.value)}
      className="min-h-14 text-[12.5px]"
    />
  );
}

function DutyPicker({
  of,
  duties,
  onChange,
}: {
  of: string;
  duties: readonly TeamDuty[];
  onChange: (duties: TeamDuty[]) => void;
}): React.JSX.Element {
  return (
    <div role="group" aria-label={`What ${of} does`} className="flex flex-wrap gap-1">
      {TEAM_DUTIES.map((duty) => {
        const on = duties.includes(duty);
        return (
          <SimpleTooltip key={duty} label={DUTY_INFO[duty].hint}>
            <button
              type="button"
              aria-pressed={on}
              onClick={() =>
                onChange(
                  TEAM_DUTIES.filter((item) => (item === duty ? !on : duties.includes(item))),
                )
              }
              className={cn(
                'flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60',
                on
                  ? 'bg-primary/12 text-primary'
                  : 'bg-foreground/[0.05] text-muted-foreground hover:text-foreground',
              )}
            >
              {on ? <Check aria-hidden className="h-2.5 w-2.5" /> : null}
              {DUTY_INFO[duty].label}
            </button>
          </SimpleTooltip>
        );
      })}
    </div>
  );
}

function Copies({
  of,
  value,
  onChange,
}: {
  of: string;
  value: number;
  onChange: (value: number) => void;
}): React.JSX.Element {
  return (
    <div role="group" aria-label={`Copies of ${of}`} className="flex items-center gap-1">
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={`One ${of} less`}
        disabled={value <= 1}
        onClick={() => onChange(value - 1)}
      >
        <Minus />
      </Button>
      <span aria-live="polite" className="min-w-12 text-center text-[12px] tabular-nums">
        {value === 1 ? '1 copy' : `${value} copies`}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={`One more ${of}`}
        disabled={value >= MAX_COPIES}
        onClick={() => onChange(value + 1)}
      >
        <Plus />
      </Button>
    </div>
  );
}

function MemberCard({
  member,
  only,
  onChange,
  onRemove,
}: {
  member: TeamMember;
  only: boolean;
  onChange: (patch: Partial<TeamMember>) => void;
  onRemove: () => void;
}): React.JSX.Element {
  const name = member.name.trim() || 'this agent';
  return (
    <li aria-label={member.name || 'New agent'} className={cn(GLASS_CARD, 'space-y-3 p-3.5')}>
      <div className="flex items-center gap-2">
        <Input
          aria-label="Name"
          placeholder="Name"
          value={member.name}
          maxLength={60}
          onChange={(event) => onChange({ name: event.target.value })}
          className="h-8 flex-1 font-medium"
        />
        <Copies of={name} value={member.copies} onChange={(copies) => onChange({ copies })} />
        <SimpleTooltip label={only ? 'A team needs at least one agent' : 'Remove'}>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={`Remove ${name}`}
            disabled={only}
            onClick={onRemove}
          >
            <Trash2 />
          </Button>
        </SimpleTooltip>
      </div>
      <Input
        aria-label={`Role of ${name}`}
        placeholder="Role, such as Backend engineer"
        value={member.role}
        maxLength={120}
        onChange={(event) => onChange({ role: event.target.value })}
        className="h-8 text-[12.5px]"
      />
      <DutyPicker of={name} duties={member.duties} onChange={(duties) => onChange({ duties })} />
      <PickFields pick={member} of={name} onChange={onChange} />
      <Instructions
        of={name}
        value={member.instructions}
        placeholder="What this agent should know or stick to. For example: Only work in apps/api, and keep functions small."
        onChange={(instructions) => onChange({ instructions })}
      />
    </li>
  );
}

function newMember(team: AgentTeam): TeamMember {
  const taken = new Set(team.members.map((member) => member.id));
  let no = team.members.length + 1;
  while (taken.has(`agent-${no}`)) no += 1;
  const last = team.members.at(-1);
  return {
    id: `agent-${no}`,
    name: `Agent ${no}`,
    role: '',
    duties: ['tests', 'build'],
    instructions: '',
    copies: 1,
    cliId: last?.cliId ?? team.head.cliId,
    model: last?.model ?? null,
    effort: last?.effort ?? null,
  };
}

export function TeamEditor({
  team,
  saving,
  onSave,
  onCancel,
}: {
  team: AgentTeam;
  saving: boolean;
  onSave: (team: AgentTeam) => void;
  onCancel: () => void;
}): React.JSX.Element {
  const [draft, setDraft] = useState(team);
  const [tried, setTried] = useState(false);
  const nameId = useId();
  const aboutId = useId();
  const problems = teamProblems(draft);
  const change = (patch: Partial<AgentTeam>): void => setDraft({ ...draft, ...patch });
  const reviewer = draft.members.some((member) => member.duties.includes('review'));

  return (
    <form
      aria-label="Team"
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        setTried(true);
        if (problems.length === 0) onSave(draft);
      }}
    >
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
        <div className="space-y-1.5">
          <Label htmlFor={nameId}>Team name</Label>
          <Input
            id={nameId}
            value={draft.name}
            maxLength={80}
            placeholder="Opus leads, Sonnet builds"
            onChange={(event) => change({ name: event.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={aboutId}>What it is for</Label>
          <Input
            id={aboutId}
            value={draft.description}
            maxLength={400}
            placeholder="You can leave this empty"
            onChange={(event) => change({ description: event.target.value })}
          />
        </div>
      </div>

      <section aria-label="Head" className="relative mx-auto max-w-xl">
        <div className={cn(GLASS_CARD, 'space-y-3 p-4 ring-1 ring-primary/25 ring-inset')}>
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/12">
              <CliLogo cliId={draft.head.cliId} className="h-4.5 w-4.5" />
            </span>
            <div className="min-w-0 flex-1">
              <Input
                aria-label="Name of the head"
                value={draft.head.name}
                maxLength={60}
                onChange={(event) => change({ head: { ...draft.head, name: event.target.value } })}
                className="h-8 font-semibold"
              />
            </div>
            <span className="text-[11.5px] font-medium text-primary">Head</span>
          </div>
          <p className="text-[11.5px] leading-snug text-muted-foreground">
            Splits the work, decides what runs side by side, answers the agents and talks to you.
            {reviewer ? '' : ' It also reviews, since nobody else in this team does.'}
          </p>
          <PickFields
            wide
            pick={draft.head}
            of="the head"
            onChange={(pick) => change({ head: { ...draft.head, ...pick } })}
          />
          <Instructions
            of="the head"
            value={draft.head.instructions}
            placeholder="What the head should keep in mind. For example: Ask me before adding a dependency."
            onChange={(instructions) => change({ head: { ...draft.head, instructions } })}
          />
        </div>
        {/* The line from the head down to its agents. */}
        <span aria-hidden className="mx-auto block h-5 w-px bg-foreground/20" />
      </section>

      <section aria-label="Agents" className="border-t border-foreground/15 pt-4">
        <ul className="grid gap-3.5 [grid-template-columns:repeat(auto-fill,minmax(min(100%,20rem),1fr))]">
          {draft.members.map((member, index) => (
            <MemberCard
              key={member.id}
              member={member}
              only={draft.members.length === 1}
              onChange={(patch) =>
                change({
                  members: draft.members.map((item, at) =>
                    at === index ? { ...item, ...patch } : item,
                  ),
                })
              }
              onRemove={() =>
                change({ members: draft.members.filter((item) => item.id !== member.id) })
              }
            />
          ))}
          {draft.members.length < MAX_MEMBERS ? (
            <li>
              <button
                type="button"
                onClick={() => change({ members: [...draft.members, newMember(draft)] })}
                className="flex h-full min-h-28 w-full cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[calc(var(--radius)+2px)] bg-foreground/[0.02] text-[12.5px] font-medium text-muted-foreground shadow-[inset_0_0_0_1px_hsl(var(--foreground)/0.1)] outline-none transition-colors hover:bg-foreground/[0.05] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
              >
                <Plus aria-hidden className="h-3.5 w-3.5" /> Add an agent
              </button>
            </li>
          ) : null}
        </ul>
      </section>

      {tried && problems.length > 0 ? (
        <Notice role="alert" tone="warning" size="sm">
          <ul className="space-y-0.5">
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </Notice>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" disabled={saving}>
          <Save /> Save team
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** A team in one line of logos and names, the head first. */
export function TeamRoster({ team }: { team: AgentTeam }): React.JSX.Element {
  return (
    <ul aria-label={`Agents of ${team.name}`} className="flex flex-wrap items-center gap-1.5">
      <li className="inline-flex h-6 items-center gap-1.5 rounded-full bg-primary/12 px-2 text-[11.5px] font-medium">
        <CliLogo cliId={team.head.cliId} className="h-3 w-3" />
        {team.head.name}
      </li>
      <li aria-hidden className="text-muted-foreground">
        <ChevronRight className="h-2.5 w-2.5" />
      </li>
      {team.members.map((member) => (
        <li
          key={member.id}
          className="inline-flex h-6 items-center gap-1.5 rounded-full bg-foreground/[0.06] px-2 text-[11.5px]"
        >
          <CliLogo cliId={member.cliId} className="h-3 w-3" />
          {member.name}
          {member.copies > 1 ? (
            <span className="text-muted-foreground tabular-nums">×{member.copies}</span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
