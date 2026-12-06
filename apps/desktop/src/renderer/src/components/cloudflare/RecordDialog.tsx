import {
  CLOUDFLARE_RECORD_TYPES,
  PROXIABLE_TYPES,
  recordName,
  recordProblem,
  TTL_CHOICES,
} from '@shared/cloudflare/dns';
import type {
  CloudflareCaaData,
  CloudflareDnsRecord,
  CloudflareRecordInput,
  CloudflareRecordType,
  CloudflareZone,
} from '@shared/cloudflareTypes';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ArrowRight, Check, CircleAlert, Clock, Cloud, Globe, Spinner } from '@/components/icons';
import { Chip, FOOTER_HAIRLINE, SECTION_HEADING, SECTION_WELL } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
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
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { cloudflareFailureText } from '@/lib/cloudflare/feedback';
import { relativeName, ttlLabel } from '@/lib/cloudflare/labels';
import { queryKeys } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { Field, SegmentedChoice } from './fields';

interface Draft {
  type: CloudflareRecordType;
  name: string;
  content: string;
  proxied: boolean;
  ttl: number;
  priority: string;
  caaFlags: string;
  caaTag: CloudflareCaaData['tag'];
  caaValue: string;
  srvPriority: string;
  srvWeight: string;
  srvPort: string;
  srvTarget: string;
  comment: string;
}

const TTL_OPTIONS = TTL_CHOICES.map((ttl) => ({ value: String(ttl), label: ttlLabel(ttl) }));

const TYPE_OPTIONS = CLOUDFLARE_RECORD_TYPES.map((type) => ({ value: type, label: type }));

/** What each type is for, shown under the picker so the choice does not need a DNS manual. */
const TYPE_HINT: Record<CloudflareRecordType, string> = {
  A: 'Points the name at an IPv4 address.',
  AAAA: 'Points the name at an IPv6 address.',
  CNAME: 'Makes the name an alias of another hostname.',
  TXT: 'Holds text, like an SPF policy or a site verification code.',
  MX: "Sends the name's email to a mail server.",
  CAA: 'Says which certificate authorities may issue certificates for the name.',
  SRV: 'Points a service, like SIP, at a host and port.',
};

/** What the preview calls the part of the record that is still missing. */
const MISSING_NOUN: Record<CloudflareRecordType, string> = {
  A: 'IPv4 address',
  AAAA: 'IPv6 address',
  CNAME: 'target',
  TXT: 'content',
  MX: 'mail server',
  CAA: 'value',
  SRV: 'target',
};

const CONTENT_LABEL: Partial<Record<CloudflareRecordType, string>> = {
  A: 'IPv4 address',
  AAAA: 'IPv6 address',
  CNAME: 'Target',
  TXT: 'Content',
  MX: 'Mail server',
};

const CONTENT_PLACEHOLDER: Partial<Record<CloudflareRecordType, string>> = {
  A: '203.0.113.10',
  AAAA: '2001:db8::10',
  CNAME: 'app.example.net',
  TXT: 'v=spf1 include:_spf.example.net -all',
  MX: 'mail.example.com',
};

function emptyDraft(): Draft {
  return {
    type: 'A',
    name: '@',
    content: '',
    proxied: true,
    ttl: 1,
    priority: '10',
    caaFlags: '0',
    caaTag: 'issue',
    caaValue: '',
    srvPriority: '10',
    srvWeight: '5',
    srvPort: '',
    srvTarget: '',
    comment: '',
  };
}

function draftOf(record: CloudflareDnsRecord, zoneName: string): Draft {
  const draft = emptyDraft();
  return {
    ...draft,
    type: record.type as CloudflareRecordType,
    name: relativeName(record.name, zoneName),
    content: record.content,
    proxied: record.proxied,
    ttl: record.ttl,
    priority: String(record.priority ?? draft.priority),
    caaFlags: String(record.caa?.flags ?? 0),
    caaTag: record.caa?.tag ?? 'issue',
    caaValue: record.caa?.value ?? '',
    srvPriority: String(record.srv?.priority ?? draft.srvPriority),
    srvWeight: String(record.srv?.weight ?? draft.srvWeight),
    srvPort: String(record.srv?.port ?? ''),
    srvTarget: record.srv?.target ?? '',
    comment: record.comment ?? '',
  };
}

/** The record's data as the DNS records list writes it, or nothing while its main field is empty. */
function previewContent(draft: Draft): string {
  switch (draft.type) {
    case 'MX':
      return draft.content.trim() && `${draft.priority} ${draft.content.trim()}`;
    case 'CAA':
      return (
        draft.caaValue.trim() && `${draft.caaFlags} ${draft.caaTag} "${draft.caaValue.trim()}"`
      );
    case 'SRV':
      return (
        draft.srvTarget.trim() &&
        `${draft.srvPriority} ${draft.srvWeight} ${draft.srvPort || '?'} ${draft.srvTarget.trim()}`
      );
    case 'TXT':
      return draft.content;
    default:
      return draft.content.trim();
  }
}

/** The record the form describes, or what is wrong with it. */
function buildInput(
  draft: Draft,
  zoneName: string,
  hadComment: boolean,
): { input: CloudflareRecordInput } | { problem: string } {
  const name = recordName(draft.name, zoneName);
  if (!name) {
    return {
      problem: 'That name cannot be used in DNS. Use letters, digits and hyphens, like app or www.',
    };
  }
  const comment = draft.comment.trim();
  const extra = comment || hadComment ? { comment } : {};
  const proxied = PROXIABLE_TYPES.has(draft.type) && draft.proxied;
  const ttl = proxied ? 1 : draft.ttl;
  let input: CloudflareRecordInput;
  switch (draft.type) {
    case 'A':
    case 'AAAA':
    case 'CNAME':
      input = { type: draft.type, name, content: draft.content.trim(), ttl, proxied, ...extra };
      break;
    case 'TXT':
      input = { type: 'TXT', name, content: draft.content, ttl, ...extra };
      break;
    case 'MX':
      input = {
        type: 'MX',
        name,
        content: draft.content.trim(),
        priority: Number(draft.priority),
        ttl,
        ...extra,
      };
      break;
    case 'CAA':
      input = {
        type: 'CAA',
        name,
        caa: { flags: Number(draft.caaFlags), tag: draft.caaTag, value: draft.caaValue.trim() },
        ttl,
        ...extra,
      };
      break;
    default:
      input = {
        type: 'SRV',
        name,
        srv: {
          priority: Number(draft.srvPriority),
          weight: Number(draft.srvWeight),
          port: draft.srvPort === '' ? Number.NaN : Number(draft.srvPort),
          target: draft.srvTarget.trim(),
        },
        ttl,
        ...extra,
      };
  }
  const problem = recordProblem(input);
  return problem ? { problem } : { input };
}

/**
 * Adding or editing one DNS record. The fields follow the type; names are typed inside the zone
 * ("@", "www") and the full name is shown as it will be saved. Proxied records always use the
 * automatic TTL, as Cloudflare requires.
 */
export function RecordDialog({
  zone,
  record,
  open,
  onOpenChange,
}: {
  zone: CloudflareZone;
  /** The record to edit; left out, the dialog adds one. */
  record?: CloudflareDnsRecord;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}): React.JSX.Element {
  const queryClient = useQueryClient();
  const id = useId();
  const [draft, setDraft] = useState<Draft>(() =>
    record ? draftOf(record, zone.name) : emptyDraft(),
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setDraft(record ? draftOf(record, zone.name) : emptyDraft());
    setProblem(null);
  }, [open, record, zone.name]);

  const update = (change: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...change }));
    setProblem(null);
  };
  const proxiable = PROXIABLE_TYPES.has(draft.type);
  const proxied = proxiable && draft.proxied;
  const fullName = recordName(draft.name, zone.name);

  async function save(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    const built = buildInput(draft, zone.name, Boolean(record?.comment));
    if ('problem' in built) {
      setProblem(built.problem);
      return;
    }
    setBusy(true);
    try {
      if (record) {
        await window.runova.cloudflare.updateRecord(zone.id, record.id, built.input);
      } else {
        await window.runova.cloudflare.createRecord(zone.id, built.input);
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.cloudflareRecords(zone.id) });
      toast.success(`Saved the ${built.input.type} record for ${built.input.name}.`);
      onOpenChange(false);
    } catch (error) {
      setProblem(cloudflareFailureText(error, queryClient));
    } finally {
      setBusy(false);
    }
  }

  const field = (name: string) => `${id}-${name}`;
  const numberField = (key: keyof Draft, label: string, placeholder?: string) => (
    <Field label={label} htmlFor={field(key)}>
      <Input
        id={field(key)}
        type="number"
        min={0}
        value={draft[key] as string}
        placeholder={placeholder}
        onChange={(event) => update({ [key]: event.target.value } as Partial<Draft>)}
      />
    </Field>
  );
  const contentField = (
    <Field label={CONTENT_LABEL[draft.type] ?? 'Content'} htmlFor={field('content')}>
      <Input
        id={field('content')}
        value={draft.content}
        autoComplete="off"
        spellCheck={false}
        placeholder={CONTENT_PLACEHOLDER[draft.type]}
        className="font-mono"
        onChange={(event) => update({ content: event.target.value })}
      />
    </Field>
  );
  const ttl = proxied ? 1 : draft.ttl;
  const shownContent = previewContent(draft);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-xl"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          nameRef.current?.focus();
        }}
      >
        {/* The content is a header, body and footer grid. Spanning all three rows keeps the
            empty rows' gaps from leaving a blank strip under the buttons. */}
        <form
          onSubmit={(event) => void save(event)}
          className="row-span-3 flex max-h-[calc(85vh-3rem)] min-h-0 flex-col gap-5"
        >
          <DialogHeader className="flex-row items-start gap-3 pr-8">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary ring-1 ring-inset ring-primary/20">
              <Globe className="h-4 w-4" />
            </span>
            <div className="min-w-0 space-y-1">
              <DialogTitle>
                {record ? `Edit the ${record.type} record` : 'Add a DNS record'}
              </DialogTitle>
              <DialogDescription>
                Changes reach Cloudflare as soon as you save. Most resolvers see them within
                minutes.
              </DialogDescription>
            </div>
          </DialogHeader>

          {/* The padding keeps a focused field's ring inside the scroller, which clips sideways
              too; the negative margin gives the fields their width back. */}
          <div className="-mx-1 min-h-0 space-y-4 overflow-y-auto px-1 py-0.5">
            <div className="space-y-2">
              <Label id={field('typeLabel')}>Type</Label>
              <SegmentedChoice
                labelledBy={field('typeLabel')}
                layoutId={field('typePill')}
                options={TYPE_OPTIONS}
                value={draft.type}
                disabled={Boolean(record)}
                fill
                onChange={(type) => update({ type, content: '' })}
              />
              <p className="text-xs text-muted-foreground">
                {record
                  ? `${TYPE_HINT[draft.type]} The type of a saved record stays as it is.`
                  : TYPE_HINT[draft.type]}
              </p>
            </div>

            <div className={cn('grid gap-3', proxiable && 'sm:grid-cols-2')}>
              <Field
                label="Name"
                htmlFor={field('name')}
                hint={
                  <>
                    Use <span className="font-mono">@</span> for {zone.name} itself.
                  </>
                }
              >
                <Input
                  ref={nameRef}
                  id={field('name')}
                  value={draft.name}
                  autoComplete="off"
                  spellCheck={false}
                  className="font-mono"
                  onChange={(event) => update({ name: event.target.value })}
                />
              </Field>
              {proxiable && contentField}
            </div>

            {draft.type === 'TXT' && (
              <Field label="Content" htmlFor={field('content')}>
                <Textarea
                  id={field('content')}
                  value={draft.content}
                  rows={3}
                  spellCheck={false}
                  placeholder={CONTENT_PLACEHOLDER.TXT}
                  className="font-mono text-xs"
                  onChange={(event) => update({ content: event.target.value })}
                />
              </Field>
            )}
            {draft.type === 'MX' && (
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_7rem]">
                {contentField}
                {numberField('priority', 'Priority')}
              </div>
            )}
            {draft.type === 'CAA' && (
              <div className="grid gap-3 sm:grid-cols-[6rem_9rem_minmax(0,1fr)]">
                {numberField('caaFlags', 'Flags')}
                <Field label="Tag" htmlFor={field('caaTag')}>
                  <Combobox
                    id={field('caaTag')}
                    searchable={false}
                    options={[
                      { value: 'issue', label: 'issue' },
                      { value: 'issuewild', label: 'issuewild' },
                      { value: 'iodef', label: 'iodef' },
                    ]}
                    value={draft.caaTag}
                    onChange={(tag) => update({ caaTag: tag as CloudflareCaaData['tag'] })}
                  />
                </Field>
                <Field label="Value" htmlFor={field('caaValue')}>
                  <Input
                    id={field('caaValue')}
                    value={draft.caaValue}
                    placeholder="letsencrypt.org"
                    className="font-mono"
                    onChange={(event) => update({ caaValue: event.target.value })}
                  />
                </Field>
              </div>
            )}
            {draft.type === 'SRV' && (
              <div className="grid gap-3 sm:grid-cols-3">
                {numberField('srvPriority', 'Priority')}
                {numberField('srvWeight', 'Weight')}
                {numberField('srvPort', 'Port', '5060')}
                <Field label="Target" htmlFor={field('srvTarget')} className="sm:col-span-3">
                  <Input
                    id={field('srvTarget')}
                    value={draft.srvTarget}
                    placeholder="sip.example.com"
                    className="font-mono"
                    onChange={(event) => update({ srvTarget: event.target.value })}
                  />
                </Field>
              </div>
            )}

            <div className={cn(SECTION_WELL, 'p-0')}>
              {proxiable && (
                <div className="flex items-center gap-3 px-3 py-2.5">
                  <RowIcon active={proxied}>
                    <Cloud className="h-3.5 w-3.5" />
                  </RowIcon>
                  <div className="min-w-0 flex-1">
                    <p id={field('proxyLabel')} className="text-sm font-medium">
                      Proxy through Cloudflare
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {proxied
                        ? 'Visitors reach Cloudflare first, which hides the address and caches.'
                        : 'DNS only: visitors reach the server directly.'}
                    </p>
                  </div>
                  <Switch
                    checked={proxied}
                    aria-labelledby={field('proxyLabel')}
                    onCheckedChange={(checked) => update({ proxied: checked })}
                  />
                </div>
              )}
              <div
                className={cn('flex items-center gap-3 px-3 py-2.5', proxiable && FOOTER_HAIRLINE)}
              >
                <RowIcon active={false}>
                  <Clock className="h-3.5 w-3.5" />
                </RowIcon>
                <div className="min-w-0 flex-1">
                  <label htmlFor={field('ttl')} className="text-sm font-medium">
                    TTL
                  </label>
                  <p className="text-xs text-muted-foreground">
                    {proxied
                      ? 'Proxied records always use Auto.'
                      : 'How long resolvers may keep the answer.'}
                  </p>
                </div>
                <Combobox
                  id={field('ttl')}
                  searchable={false}
                  options={TTL_OPTIONS}
                  value={String(ttl)}
                  disabled={proxied}
                  className="w-32 shrink-0"
                  onChange={(next) => update({ ttl: Number(next) })}
                />
              </div>
            </div>

            <div className="min-w-0 space-y-1.5">
              <div className="flex items-baseline justify-between gap-2">
                <Label htmlFor={field('comment')}>Comment</Label>
                <span className="text-xs text-muted-foreground">Optional</span>
              </div>
              <Input
                id={field('comment')}
                value={draft.comment}
                maxLength={500}
                placeholder="Only you see it; DNS ignores it."
                onChange={(event) => update({ comment: event.target.value })}
              />
            </div>

            <section
              aria-labelledby={field('previewLabel')}
              className={cn(SECTION_WELL, 'space-y-2.5')}
            >
              <p id={field('previewLabel')} className={SECTION_HEADING}>
                Preview
              </p>
              <div className="flex items-start gap-3">
                <span className="flex h-6 min-w-11 shrink-0 items-center justify-center rounded-md bg-primary/12 px-1.5 font-mono text-[11px] font-semibold text-primary">
                  {draft.type}
                </span>
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="truncate font-mono text-[13px] leading-6">
                    {fullName ?? (
                      <span className="font-sans text-destructive">a name DNS cannot hold</span>
                    )}
                  </p>
                  <p className="flex min-w-0 items-center gap-1.5 font-mono text-xs text-muted-foreground">
                    <ArrowRight className="h-3 w-3 shrink-0 opacity-60" />
                    {shownContent ? (
                      <span className="truncate text-foreground/80">{shownContent}</span>
                    ) : (
                      <span className="truncate font-sans italic">
                        No {MISSING_NOUN[draft.type]} yet
                      </span>
                    )}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1 pt-0.5">
                  {proxiable && (
                    <Chip tone={proxied ? 'warning' : 'neutral'}>
                      <Cloud />
                      {proxied ? 'Proxied' : 'DNS only'}
                    </Chip>
                  )}
                  <Chip>
                    <Clock />
                    {ttlLabel(ttl)}
                  </Chip>
                </div>
              </div>
            </section>
          </div>

          {/* Outside the scroller, so the reason a save was refused is never scrolled away. */}
          {problem && (
            <p
              role="alert"
              className="-mt-1 flex shrink-0 items-start gap-2 rounded-xl bg-destructive/10 p-3 text-xs text-destructive ring-1 ring-inset ring-destructive/20"
            >
              <CircleAlert className="mt-px h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 break-words">{problem}</span>
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? (
                <Spinner className="h-3.5 w-3.5 motion-safe:animate-spin" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
              Save record
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The small tile in front of a setting row, tinted Cloudflare orange while it is on. */
function RowIcon({
  active,
  children,
}: {
  active: boolean;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <span
      aria-hidden
      className={cn(
        'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors',
        active ? 'bg-warning/12 text-warning' : 'bg-foreground/[0.06] text-muted-foreground',
      )}
    >
      {children}
    </span>
  );
}
