import {
  buildTaskDraftPrompt,
  CLI_REGISTRY,
  parseTaskDraft,
  RELAY_PRIORITIES,
  RELAY_SIZES,
  type RelayItem,
  type RelayPriority,
  type RelaySize,
  type TaskDraftContext,
  type TaskDraftFields,
} from '@runova/core';
import type { RelayTaskCard } from '@shared/relayTypes';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Sparkles, Spinner } from '@/components/icons';
import { Notice } from '@/components/pageKit';
import {
  OTHER_MIC_BUSY,
  SpeechLanguageChip,
  useSpeechSettings,
  VoiceRecordButton,
  VoiceRecordingStrip,
} from '@/components/promptBuilder/VoiceControls';
import { Button } from '@/components/ui/button';
import { localToday } from '@/components/ui/calendar';
import { Combobox, type ComboboxOption } from '@/components/ui/combobox';
import { DatePicker } from '@/components/ui/date-picker';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useVoiceInput } from '@/hooks/useVoiceInput';
import { askPromptEngine, promptEngineSetupError, promptEngineUsesCli } from '@/lib/promptProvider';
import { queryKeys } from '@/lib/queryKeys';
import { PRIORITY_WORDS, SIZE_WORDS } from './planView';

const NONE = '';

interface Form {
  title: string;
  priority: RelayPriority | typeof NONE;
  size: RelaySize | typeof NONE;
  milestone: string;
  labels: string;
  agent: string;
  due: string;
  depends: string;
  body: string;
}

function formFor(task: RelayTaskCard | null, body: string): Form {
  return {
    title: task?.title ?? '',
    priority: task?.priority ?? NONE,
    size: task?.size ?? NONE,
    milestone: task?.milestone ?? NONE,
    labels: task?.labels.join(', ') ?? '',
    agent: task?.agent ?? '',
    due: task?.due ?? '',
    depends: task?.depends.join(', ') ?? '',
    body,
  };
}

const NEW_BODY =
  '## Goal\n\n\n\n## Scope\n\n\n\n## Acceptance criteria\n\n- [ ] \n\n## Test plan\n\n';

function splitList(text: string): string[] {
  return text
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

/** The form as the AI reads it. */
function draftOf(form: Form): TaskDraftFields {
  return {
    title: form.title.trim(),
    priority: form.priority || null,
    size: form.size || null,
    milestone: form.milestone || null,
    labels: splitList(form.labels),
    depends: splitList(form.depends).map((id) => id.toUpperCase()),
    agent: form.agent.trim() || null,
    due: form.due || null,
    spec: form.body,
  };
}

/** The AI's answer back in the form. An answer with no spec keeps the one already there. */
function formOf(draft: TaskDraftFields, current: Form): Form {
  return {
    title: draft.title,
    priority: draft.priority ?? NONE,
    size: draft.size ?? NONE,
    milestone: draft.milestone ?? NONE,
    labels: draft.labels.join(', '),
    agent: draft.agent ?? '',
    due: draft.due ?? '',
    depends: draft.depends.join(', '),
    body: draft.spec || current.body,
  };
}

/** Every CLI a task may name as its agent: the relay runs a task with its agent as the cliId. */
const AGENT_IDS = CLI_REGISTRY.map((cli) => cli.id);

const PRIORITY_OPTIONS: ComboboxOption[] = RELAY_PRIORITIES.map((value) => ({
  value,
  label: PRIORITY_WORDS[value],
}));
const SIZE_OPTIONS: ComboboxOption[] = RELAY_SIZES.map((value) => ({
  value,
  label: SIZE_WORDS[value],
}));

interface FillRun {
  requestId: string;
  viaCli: boolean;
}

/**
 * Adds a task, or edits one: its planning fields and its spec as Markdown (E122). Only what changed
 * is written, and Runova keeps the rest of the file as it was. The user can also describe the task
 * in plain words and let the AI fill the fields (with whatever Prompt Builder writes with); nothing
 * is saved until they add it.
 */
export function TaskEditDialog({
  open,
  onOpenChange,
  projectId,
  task,
  body,
  milestones,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  /** The task to edit, or null to add one. */
  task: RelayTaskCard | null;
  /** The task's body as it is now. */
  body: string;
  milestones: readonly RelayItem[];
  onCreated?: (taskId: string) => void;
}): React.JSX.Element {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<Form>(() => formFor(task, task ? body : NEW_BODY));
  const [saving, setSaving] = useState(false);
  const [request, setRequest] = useState('');
  const [filling, setFilling] = useState(false);
  const [fillError, setFillError] = useState<string | null>(null);
  const [filled, setFilled] = useState(false);
  const runRef = useRef<FillRun | null>(null);

  const settingsQuery = useQuery({
    queryKey: queryKeys.settings,
    queryFn: () => window.runova.settings.get(),
  });

  // Dictation lands after whatever is already typed. The transcription callback outlives the
  // render that started it, so it reads the latest request through a ref.
  const requestRef = useRef(request);
  requestRef.current = request;
  const speech = useSpeechSettings(settingsQuery.data);
  const voice = useVoiceInput({
    language: speech.language,
    onText: (text) => {
      const existing = requestRef.current.trim();
      setRequest(existing ? `${existing} ${text}` : text);
    },
  });

  useEffect(() => {
    if (voice.error) toast.error(voice.error);
  }, [voice.error]);

  /** Stops a fill that is still running; its answer, if it comes, is thrown away. */
  function stopFill(): void {
    const run = runRef.current;
    if (!run) return;
    runRef.current = null;
    setFilling(false);
    void (run.viaCli
      ? window.runova.ai.cancelAskCli(run.requestId)
      : window.runova.ai.cancel(run.requestId));
  }
  const stopFillRef = useRef(stopFill);
  stopFillRef.current = stopFill;

  useEffect(() => {
    if (open) {
      setForm(formFor(task, task ? body : NEW_BODY));
      setRequest('');
      setFillError(null);
      setFilled(false);
    } else {
      stopFillRef.current();
    }
  }, [open, task, body]);

  useEffect(() => () => stopFillRef.current(), []);

  const field =
    <K extends keyof Form>(key: K) =>
    (value: Form[K]) =>
      setForm((current) => ({ ...current, [key]: value }));

  /** What the board offers to pick from: its other tasks, the labels they use, the milestones. */
  async function draftContext(): Promise<TaskDraftContext> {
    const board = await queryClient
      .fetchQuery({
        queryKey: queryKeys.relayBoard(projectId),
        queryFn: () => window.runova.relay.board(projectId),
        staleTime: 30_000,
      })
      .catch(() => null);
    const others = (board?.tasks ?? []).filter((entry) => entry.id !== task?.id);
    return {
      milestones: milestones.map((entry) => ({ id: entry.id, title: entry.title })),
      tasks: others.map((entry) => ({ id: entry.id, title: entry.title })),
      labels: [...new Set(others.flatMap((entry) => entry.labels))].sort(),
      agents: AGENT_IDS,
    };
  }

  async function fill(): Promise<void> {
    const text = request.trim();
    if (!text || runRef.current) return;
    const settings = settingsQuery.data ?? (await window.runova.settings.get());
    const setupError = promptEngineSetupError(settings);
    if (setupError) {
      toast.error(setupError);
      return;
    }
    const run: FillRun = {
      requestId: crypto.randomUUID(),
      viaCli: promptEngineUsesCli(settings),
    };
    runRef.current = run;
    setFilling(true);
    setFillError(null);
    setFilled(false);
    try {
      const context = await draftContext();
      if (runRef.current !== run) return;
      const prompt = buildTaskDraftPrompt({
        request: text,
        current: draftOf(form),
        today: localToday(),
        ...context,
      });
      const result = await askPromptEngine(settings, prompt, run.requestId);
      if (runRef.current !== run || result.cancelled) return;
      if (!result.ok) {
        setFillError(result.error || 'The AI could not fill in the task.');
        return;
      }
      const parsed = parseTaskDraft(result.text, context);
      if (!parsed.ok) {
        setFillError(parsed.error);
        return;
      }
      setForm((current) => formOf(parsed.draft, current));
      setFilled(true);
    } catch (error) {
      if (runRef.current === run) {
        setFillError(error instanceof Error ? error.message : String(error));
      }
    } finally {
      if (runRef.current === run) {
        runRef.current = null;
        setFilling(false);
      }
    }
  }

  async function save(): Promise<void> {
    if (!form.title.trim()) return;
    setSaving(true);
    const common = {
      priority: form.priority || null,
      size: form.size || null,
      milestone: form.milestone || null,
      labels: splitList(form.labels),
      agent: form.agent.trim() || null,
      due: form.due || null,
      depends: splitList(form.depends).map((id) => id.toUpperCase()),
    };
    try {
      if (task) {
        await window.runova.relay.updateTask(projectId, task.id, {
          title: form.title.trim(),
          ...common,
        });
        if (form.body.trim() !== body.trim()) {
          await window.runova.relay.saveTaskBody(projectId, task.id, form.body);
        }
      } else {
        const id = await window.runova.relay.createTask(projectId, {
          title: form.title.trim(),
          ...common,
        });
        if (form.body.trim()) await window.runova.relay.saveTaskBody(projectId, id, form.body);
        onCreated?.(id);
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.relayBoard(projectId) });
      if (task) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.relayTask(projectId, task.id) });
      }
      onOpenChange(false);
    } catch (error) {
      toast.error(task ? 'Could not save the task' : 'Could not add the task', {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setSaving(false);
    }
  }

  const milestoneOptions: ComboboxOption[] = milestones.map((milestone) => ({
    value: milestone.id,
    label: `${milestone.id} ${milestone.title}`,
    keywords: [milestone.title],
  }));
  const label = 'text-xs text-muted-foreground';
  const recording = voice.status === 'recording';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88vh] max-w-2xl flex-col">
        <DialogHeader>
          <DialogTitle>{task ? `Edit ${task.id}` : 'New task'}</DialogTitle>
          <DialogDescription>
            {task
              ? 'Changes go into the task file. Runova keeps everything else in it as it was.'
              : 'Runova gives it the next free id and adds it to the board as To do.'}
          </DialogDescription>
        </DialogHeader>
        <div className="-mx-1 min-h-0 flex-1 space-y-4 overflow-y-auto px-1 py-1">
          <section
            aria-label="Fill with AI"
            className="space-y-2 rounded-2xl border border-primary/20 bg-primary/[0.04] p-3"
          >
            <div className="flex min-h-6 items-center justify-between gap-2">
              <Label htmlFor="task-ai-request" className="flex items-center gap-1.5 text-xs">
                <Sparkles aria-hidden className="h-3.5 w-3.5 text-primary" />
                Describe the task
              </Label>
              {recording ? <VoiceRecordingStrip voice={voice} /> : null}
            </div>
            <Textarea
              id="task-ai-request"
              value={request}
              disabled={filling}
              placeholder={
                task
                  ? 'What should change? For example: make it high priority and add a test for the empty state'
                  : 'What should the task do? For example: add CSV export to the reports page, high priority, part of M003'
              }
              onChange={(event) => setRequest(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                  event.preventDefault();
                  void fill();
                }
              }}
              className="min-h-16 bg-background/60 text-sm"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] text-muted-foreground">
                {filled
                  ? 'Filled by AI. Check the fields before you save.'
                  : 'AI fills in the fields below. Nothing is saved until you do.'}
              </p>
              <div className="flex items-center gap-1.5">
                {voice.supported && !recording ? (
                  <SpeechLanguageChip
                    language={speech.language}
                    modelKey={speech.model}
                    disabled={voice.status !== 'idle' || speech.save.isPending}
                    onLanguageChange={(code) => speech.save.mutate({ speechLanguage: code })}
                    onModelChange={(key) => speech.save.mutate({ speechModel: key })}
                  />
                ) : null}
                {voice.supported ? (
                  <VoiceRecordButton
                    voice={voice}
                    idleText="Dictate"
                    idleLabel="Dictate the task"
                    blockedReason={filling ? OTHER_MIC_BUSY : null}
                  />
                ) : null}
                {filling ? (
                  <Button type="button" variant="ghost" size="sm" onClick={stopFill}>
                    <Spinner className="animate-spin" /> Stop
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="soft"
                    size="sm"
                    disabled={!request.trim()}
                    onClick={() => void fill()}
                  >
                    <Sparkles /> Fill with AI
                  </Button>
                )}
              </div>
            </div>
            {fillError ? (
              <Notice tone="destructive" size="sm">
                {fillError}
              </Notice>
            ) : null}
          </section>

          <div className="space-y-1">
            <Label htmlFor="task-title" className={label}>
              Title
            </Label>
            <Input
              id="task-title"
              value={form.title}
              onChange={(event) => field('title')(event.target.value)}
              className="h-8 text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="space-y-1">
              <Label htmlFor="task-priority" className={label}>
                Priority
              </Label>
              <Combobox
                id="task-priority"
                ariaLabel="Priority"
                searchable={false}
                clearable
                placeholder="None"
                options={PRIORITY_OPTIONS}
                value={form.priority}
                onChange={(value) => field('priority')(value as Form['priority'])}
                className="h-8 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="task-size" className={label}>
                Size
              </Label>
              <Combobox
                id="task-size"
                ariaLabel="Size"
                searchable={false}
                clearable
                placeholder="None"
                options={SIZE_OPTIONS}
                value={form.size}
                onChange={(value) => field('size')(value as Form['size'])}
                className="h-8 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="task-milestone" className={label}>
                Milestone
              </Label>
              <Combobox
                id="task-milestone"
                ariaLabel="Milestone"
                clearable
                placeholder="None"
                searchPlaceholder="Search milestones…"
                emptyText="No milestones yet."
                options={milestoneOptions}
                value={form.milestone}
                onChange={field('milestone')}
                className="h-8 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="task-due" className={label}>
                Due
              </Label>
              <DatePicker
                id="task-due"
                aria-label="Due"
                clearable
                placeholder="No date"
                value={form.due}
                onChange={field('due')}
                className="h-8 text-xs"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="task-labels" className={label}>
                Labels
              </Label>
              <Input
                id="task-labels"
                placeholder="api, ui"
                value={form.labels}
                onChange={(event) => field('labels')(event.target.value)}
                className="h-8 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="task-depends" className={label}>
                Depends on
              </Label>
              <Input
                id="task-depends"
                placeholder="T001, T002"
                value={form.depends}
                onChange={(event) => field('depends')(event.target.value)}
                className="h-8 font-mono text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="task-agent" className={label}>
                Agent
              </Label>
              <Input
                id="task-agent"
                placeholder="The relay's choice"
                value={form.agent}
                onChange={(event) => field('agent')(event.target.value)}
                className="h-8 font-mono text-xs"
              />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="task-body" className={label}>
              Spec (Markdown)
            </Label>
            <Textarea
              id="task-body"
              value={form.body}
              onChange={(event) => field('body')(event.target.value)}
              className="min-h-64 font-mono text-xs"
            />
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={saving || filling || !form.title.trim()}
            onClick={() => void save()}
          >
            {saving ? <Spinner className="animate-spin" /> : null}
            {task ? 'Save' : 'Add task'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
