import { Plus, X } from 'lucide-react';
import { type ReactNode, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  BOARD_LIMITS,
  type BoardProblem,
  type BoardRule,
  defaultPart,
  hasNoCard,
  problemText,
  type RuleDefinition,
  type RulePart,
  type RuleRole,
  ruleProblem,
  ruleText,
  SPECS,
  specOf,
  transport,
} from '@/lib/account/boards';
import { cn } from '@/lib/utils';
import { AppInput, AppSelect } from '../fields';
import { useBoard } from './context';
import { IconButton, PartLabel } from './parts';
import { RulePartFields } from './RulePartFields';

/** Where the person is, which is where "at 09:00" means. */
export const here = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

/** A part with an id of its own, so that taking one out does not mix up the fields of the others. */
interface Row {
  key: number;
  part: RulePart;
}

export interface RuleDraft {
  /** The rule that is changed, or null for a new one. */
  rule: BoardRule | null;
  name: string;
  start: RuleDefinition;
}

/** What the server found, by the part it is in: `actions[1]`. */
const serverProblems = (problem: BoardProblem): Record<string, string> =>
  Object.fromEntries(
    Object.entries(problem.errors).flatMap(([at, [first]]) => (first ? [[at, first]] : [])),
  );

function PartType({
  kind,
  label,
  value,
  onChange,
}: {
  kind: RuleRole;
  label: string;
  value: string;
  onChange: (type: string) => void;
}) {
  const groups = [...new Set(SPECS[kind].map((spec) => spec.group))];
  const options = (group: string) =>
    SPECS[kind]
      .filter((spec) => spec.group === group)
      .map((spec) => (
        <option key={spec.type} value={spec.type}>
          {spec.label}
        </option>
      ));
  return (
    <AppSelect aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
      {groups.map((group) =>
        group ? (
          <optgroup key={group} label={group}>
            {options(group)}
          </optgroup>
        ) : (
          options(group)
        ),
      )}
    </AppSelect>
  );
}

function Problem({ text }: { text: string | undefined }) {
  return text ? (
    <p role="alert" className="text-destructive text-xs">
      {text}
    </p>
  ) : null;
}

function Step({ word, about, children }: { word: string; about: string; children: ReactNode }) {
  return (
    <section aria-label={word} className="relative pl-10">
      <span
        aria-hidden
        className="absolute top-8 bottom-[-1.25rem] left-[13px] w-px bg-foreground/12 [section:last-of-type>&]:hidden"
      />
      <span
        aria-hidden
        className="absolute top-0.5 left-0 size-[27px] rounded-full bg-primary/15 ring-1 ring-primary/40 ring-inset after:absolute after:inset-[9px] after:rounded-full after:bg-primary"
      />
      <h3 className="font-sans font-semibold text-[0.95rem] tracking-normal">{word}</h3>
      <p className="mb-3 text-muted-foreground text-xs">{about}</p>
      {children}
    </section>
  );
}

const BOX =
  'space-y-3 rounded-inner bg-foreground/[0.035] p-3 ring-1 ring-foreground/[0.07] ring-inset';

/** Builds a rule out of When, If and Then, and says all the while what it comes to. */
export function RuleEditor({
  draft,
  onDone,
}: {
  draft: RuleDraft;
  /** The rule as the server has it now, or nothing when it was left as it was. */
  onDone: (saved?: BoardRule) => void;
}) {
  const { content } = useBoard();
  const nameId = useId();
  const keys = useRef(0);
  const row = (part: RulePart): Row => ({ key: keys.current++, part });
  const [name, setName] = useState(draft.name);
  const [trigger, setTrigger] = useState(draft.start.trigger);
  const [conditions, setConditions] = useState(() => draft.start.conditions.map(row));
  const [actions, setActions] = useState(() => draft.start.actions.map(row));
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [other, setOther] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const rule: RuleDefinition = {
    trigger,
    conditions: conditions.map((each) => each.part),
    actions: actions.map((each) => each.part),
  };
  const text = ruleText(rule, content);
  const noCard = hasNoCard(trigger);
  const part = (kind: RuleRole, type: string): RulePart => {
    const spec = specOf(kind, type) ?? SPECS[kind][0];
    return spec ? defaultPart(spec, content, here()) : { type };
  };
  const clear = () => {
    setProblems({});
    setOther(null);
  };

  const save = async () => {
    const missing = ruleProblem(rule);
    if (missing) {
      setProblems({ [missing.at]: missing.text });
      return;
    }
    clear();
    setBusy(true);
    const body = {
      // Without a name it has the one it describes itself with.
      name: name.trim() || text.slice(0, BOARD_LIMITS.ruleName),
      ...(!draft.rule && { enabled: true }),
      ...rule,
      actions: rule.actions.map((each) =>
        each.items ? { ...each, items: each.items.map((i) => i.trim()).filter(Boolean) } : each,
      ),
    };
    const answer = draft.rule
      ? await transport.request<BoardRule>(`/board-rules/${draft.rule.id}`, {
          method: 'PATCH',
          body,
        })
      : await transport.request<BoardRule>(`/boards/${content.board.id}/rules`, {
          method: 'POST',
          body,
        });
    setBusy(false);
    if (answer.ok) {
      onDone(answer.value);
      return;
    }
    const found = serverProblems(answer.problem);
    setProblems(found);
    const parts = Object.keys(found).some((at) => /^(trigger|conditions|actions)/.test(at));
    if (!parts) setOther(problemText(answer.problem));
  };

  const list = (
    kind: 'condition' | 'action',
    rows: Row[],
    set: (change: (rows: Row[]) => Row[]) => void,
  ) => (
    <ul className="space-y-2.5">
      {rows.map(({ key, part: each }, index) => {
        const spec = specOf(kind, each.type);
        const number = `${kind === 'condition' ? 'Condition' : 'Action'} ${index + 1}`;
        const change = (next: RulePart) => {
          clear();
          set((before) => before.map((old) => (old.key === key ? { key, part: next } : old)));
        };
        return (
          <li key={key} className={BOX}>
            <div className="flex items-center gap-2">
              {kind === 'condition' && (
                <AppSelect
                  aria-label={`${number}: is it so or not`}
                  className="w-auto shrink-0 pr-8"
                  value={each.not ? 'not' : 'is'}
                  onChange={(event) => {
                    const { not: _, ...rest } = each;
                    change(event.target.value === 'not' ? { ...rest, not: true } : rest);
                  }}
                >
                  <option value="is">Is so</option>
                  <option value="not">Is not so</option>
                </AppSelect>
              )}
              <div className="min-w-0 flex-1">
                <PartType
                  kind={kind}
                  label={number}
                  value={each.type}
                  onChange={(type) =>
                    change({
                      ...part(kind, type),
                      ...(each.not && kind === 'condition' && { not: true }),
                    })
                  }
                />
              </div>
              {(kind === 'condition' || rows.length > 1) && (
                <IconButton
                  label={`Take out ${number.toLowerCase()}`}
                  className="text-muted-foreground hover:text-foreground"
                  onClick={() => {
                    clear();
                    set((before) => before.filter((old) => old.key !== key));
                  }}
                >
                  <X />
                </IconButton>
              )}
            </div>
            {spec && (
              <RulePartFields
                kind={kind}
                spec={spec}
                part={each}
                content={content}
                onChange={change}
              />
            )}
            <Problem text={problems[`${kind}s[${index}]`]} />
          </li>
        );
      })}
    </ul>
  );
  const when = specOf('trigger', trigger.type);

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div className="board-scroll min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="mx-auto max-w-2xl space-y-5">
          <div>
            <PartLabel htmlFor={nameId}>Name</PartLabel>
            <AppInput
              id={nameId}
              value={name}
              maxLength={BOARD_LIMITS.ruleName}
              placeholder="What it is for"
              autoComplete="off"
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <Step word="When" about="What sets it off.">
            <div className={BOX}>
              <PartType
                kind="trigger"
                label="When"
                value={trigger.type}
                onChange={(type) => {
                  clear();
                  setTrigger(part('trigger', type));
                }}
              />
              {when && (
                <RulePartFields
                  kind="trigger"
                  spec={when}
                  part={trigger}
                  content={content}
                  onChange={(next) => {
                    clear();
                    setTrigger(next);
                  }}
                />
              )}
              <Problem text={problems.trigger} />
            </div>
          </Step>
          <Step
            word="If"
            about={
              noCard
                ? 'Which cards it is about. It acts on every open card that is all of these.'
                : 'Only for cards that are all of these. Leave it empty for every card.'
            }
          >
            {list('condition', conditions, setConditions)}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className={cn(conditions.length > 0 && 'mt-2')}
              disabled={conditions.length >= BOARD_LIMITS.ruleParts}
              onClick={() => {
                clear();
                const type = content.labels.length > 0 ? 'label' : 'list';
                setConditions((before) => [...before, row(part('condition', type))]);
              }}
            >
              <Plus aria-hidden />
              Add a condition
            </Button>
            <Problem text={problems.conditions} />
          </Step>
          <Step word="Then" about="What it does, one after another.">
            {list('action', actions, setActions)}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="mt-2"
              disabled={actions.length >= BOARD_LIMITS.ruleParts}
              onClick={() => {
                clear();
                setActions((before) => [...before, row(part('action', 'move'))]);
              }}
            >
              <Plus aria-hidden />
              Add an action
            </Button>
            <Problem text={problems.actions} />
          </Step>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3 border-foreground/[0.08] border-t bg-foreground/[0.02] px-4 py-3 sm:px-6">
        <div className="min-w-[min(100%,16rem)] flex-1">
          <p aria-live="polite" className="text-sm leading-relaxed">
            {text}
          </p>
          <Problem text={other ?? problems.name} />
        </div>
        <div className="ml-auto flex gap-2">
          <Button type="button" variant="ghost" onClick={() => onDone()}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save the rule'}
          </Button>
        </div>
      </div>
    </form>
  );
}
