import type {
  SiteFirewallExclusion,
  WafFindingGroup,
} from '@shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import {
  exclusionPathProblem,
  exclusionPreview,
  exclusionWords,
  MAX_EXCLUSION_PATH,
  MAX_EXCLUSIONS,
  sameExclusion,
} from '@shared/deploy/wafExclusions';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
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
import { Radio } from '@/components/ui/radio';
import { cn } from '@/lib/utils';
import { WAF_TEXT } from './text';

type Scope = 'rulePath' | 'rule' | 'path';
const SCOPES: readonly Scope[] = ['rulePath', 'rule', 'path'];

/**
 * "Allow this here" for one finding (T041): pick how far the exclusion reaches (the rule on this
 * path, the rule on the whole site, or every rule on the path), see in words and as the rule the
 * core will write what it lets through, then add it to the site's draft. Nothing goes live until
 * the site is saved and applied.
 */
export function AllowDialog({
  group,
  exclusions,
  onClose,
  onAdd,
}: {
  group: WafFindingGroup;
  exclusions: readonly SiteFirewallExclusion[];
  onClose: () => void;
  onAdd: (exclusion: SiteFirewallExclusion) => void;
}): React.JSX.Element {
  const ids = useId();
  const [scope, setScope] = useState<Scope>('rulePath');
  const [path, setPath] = useState(group.path);
  const usesPath = scope !== 'rule';
  const pathProblem = usesPath ? exclusionPathProblem(path) : null;
  const exclusion: SiteFirewallExclusion =
    scope === 'rule'
      ? { ruleId: group.ruleId }
      : scope === 'path'
        ? { path }
        : { ruleId: group.ruleId, path };
  const duplicate = exclusions.some((known) => sameExclusion(known, exclusion));
  const full = exclusions.length >= MAX_EXCLUSIONS;
  const refusal = pathProblem ?? (duplicate ? WAF_TEXT.duplicate : full ? WAF_TEXT.full : null);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{WAF_TEXT.allow}</DialogTitle>
          <DialogDescription>{WAF_TEXT.dialogBody}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (refusal === null) onAdd(exclusion);
          }}
        >
          <div className="rounded-lg bg-foreground/[0.04] px-3 py-2 text-xs">
            <span className="font-mono text-foreground">{group.ruleId}</span>{' '}
            <span className="text-muted-foreground">{group.message}</span>
          </div>
          <fieldset className="space-y-2">
            {SCOPES.map((value) => {
              const id = `${ids}-${value}`;
              const words = WAF_TEXT.scopes[value](group.ruleId);
              return (
                <label
                  key={value}
                  htmlFor={id}
                  className={cn(
                    'flex cursor-pointer items-start gap-3 rounded-lg px-3 py-2.5 transition-colors',
                    scope === value
                      ? 'bg-primary/[0.08] ring-1 ring-primary/40'
                      : 'bg-foreground/[0.04] hover:bg-foreground/[0.06]',
                  )}
                >
                  <Radio
                    id={id}
                    name={`${ids}-scope`}
                    checked={scope === value}
                    onChange={() => setScope(value)}
                    aria-labelledby={`${id}-label`}
                    aria-describedby={`${id}-hint`}
                    className="mt-0.5"
                  />
                  <span className="space-y-0.5">
                    <span id={`${id}-label`} className="block text-sm font-medium">
                      {words.label}
                    </span>
                    <span id={`${id}-hint`} className="block text-xs text-muted-foreground">
                      {words.hint}
                    </span>
                  </span>
                </label>
              );
            })}
          </fieldset>
          {usesPath && (
            <div className="space-y-1.5">
              <Label htmlFor={`${ids}-path-input`}>{WAF_TEXT.path}</Label>
              <Input
                id={`${ids}-path-input`}
                value={path}
                spellCheck={false}
                autoComplete="off"
                maxLength={MAX_EXCLUSION_PATH + 50}
                className="font-mono"
                aria-invalid={pathProblem !== null}
                onChange={(event) => setPath(event.target.value)}
              />
            </div>
          )}
          <div className="space-y-1.5">
            <p className="text-sm font-medium">{WAF_TEXT.preview}</p>
            <div className="space-y-2 rounded-lg bg-foreground/[0.04] p-3">
              {pathProblem === null && (
                <>
                  <p className="text-sm text-foreground">{exclusionWords(exclusion)}</p>
                  <pre className="overflow-x-auto whitespace-pre-wrap break-all font-mono text-[11px] leading-relaxed text-muted-foreground">
                    {exclusionPreview(exclusion, exclusions.length)}
                  </pre>
                </>
              )}
              {refusal !== null && (
                <p role="alert" className="text-xs text-destructive">
                  {refusal}
                </p>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={refusal !== null}>
              {WAF_TEXT.add}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
