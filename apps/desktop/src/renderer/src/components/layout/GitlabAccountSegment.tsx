import * as PopoverPrimitive from '@radix-ui/react-popover';
import { serverHost } from '@runova/core';
import { connectionState } from '@/components/forge/connectionState';
import { openConnectGitlab, openGitlabUnlock } from '@/components/forge/gitlabDialogsStore';
import { useGitlabConnections } from '@/components/forge/useGitlabConnections';
import { Gitlab, Plus, TriangleAlert } from '@/components/icons';
import { Chip } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { focusPanel, PanelTitle, PopSegment } from './statusBarKit';

/**
 * Who Runova is signed in as on GitLab, next to the same for GitHub. Only there once a server is
 * connected, since most people use one host or the other.
 */
export function GitlabAccountSegment(): React.JSX.Element | null {
  const connections = useGitlabConnections().data ?? [];
  const [only] = connections;
  if (!only) return null;
  const attention = connections.filter((one) => connectionState(one).attention).length;
  const what =
    connections.length === 1 ? `signed in as ${only.username}` : `${connections.length} servers`;
  const flag = attention === 0 ? '' : `, ${attention} needs a look`;
  return (
    <PopSegment
      label={`GitLab: ${what}${flag}`}
      width="w-80"
      onOpenAutoFocus={focusPanel}
      className={cn(attention > 0 && 'text-warning hover:text-warning')}
      panel={
        <>
          <PanelTitle title="GitLab accounts" detail="Access tokens" />
          <ul className="space-y-2">
            {connections.map((one) => {
              const state = connectionState(one);
              return (
                <li key={one.id} className="flex items-start gap-2.5">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gitlab/12 text-gitlab">
                    <Gitlab className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold">{serverHost(one.baseUrl)}</p>
                    <p className="truncate text-[11px] text-muted-foreground">@{one.username}</p>
                    {state.attention ? (
                      <p className="mt-0.5 line-clamp-3 text-[11px] text-warning">{state.label}</p>
                    ) : null}
                  </div>
                  {one.locked ? (
                    <PopoverPrimitive.Close asChild>
                      <Button size="xs" variant="soft" onClick={openGitlabUnlock}>
                        Unlock
                      </Button>
                    </PopoverPrimitive.Close>
                  ) : state.attention ? (
                    <PopoverPrimitive.Close asChild>
                      <Button
                        size="xs"
                        variant="soft"
                        onClick={() => openConnectGitlab({ server: one.baseUrl })}
                      >
                        Replace token
                      </Button>
                    </PopoverPrimitive.Close>
                  ) : (
                    <Chip tone="success" dot>
                      Connected
                    </Chip>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="mt-3 border-t border-border/60 pt-2">
            <PopoverPrimitive.Close asChild>
              <Button variant="ghost" size="xs" onClick={() => openConnectGitlab()}>
                <Plus /> Add a server
              </Button>
            </PopoverPrimitive.Close>
          </div>
        </>
      }
    >
      <Gitlab className={cn('h-2.5 w-2.5', attention === 0 && 'text-gitlab')} />
      <span className="max-w-[9rem] truncate">
        {connections.length === 1 ? `@${only.username}` : `${connections.length} servers`}
      </span>
      {attention > 0 ? <TriangleAlert className="h-3 w-3 shrink-0" /> : null}
    </PopSegment>
  );
}
