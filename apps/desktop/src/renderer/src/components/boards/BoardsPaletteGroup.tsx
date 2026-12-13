import { type BoardSummary } from '@shared/boards/model';
import { useQuery } from '@tanstack/react-query';
import { Command as CommandPrimitive } from 'cmdk';
import { useNavigate } from 'react-router-dom';
import { ListChecks, Lock, Search } from '@/components/icons';
import { useAccountStatus } from '@/hooks/useAccount';
import { queryKeys } from '@/lib/queryKeys';
import { SquareKanban } from './kit/icons';
import { transport } from './kit/server';

// Same look as the palette's other groups.
const groupClass =
  'px-1 py-1 text-xs font-medium text-muted-foreground [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-[0.08em] [&_[cmdk-group-heading]]:text-muted-foreground/60';
const itemClass =
  'flex cursor-pointer select-none items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-foreground outline-none transition-colors aria-selected:bg-foreground/[0.07] aria-selected:text-foreground';
const iconClass = 'h-3.5 w-3.5 shrink-0 text-muted-foreground';

/**
 * Boards in the command palette (E143): the ones you can open, your own work, and a search through
 * every card for what was typed. Only once something is typed, and only with an account.
 */
export function BoardsPaletteGroup({
  enabled,
  query,
  onDone,
}: {
  enabled: boolean;
  query: string;
  onDone: () => void;
}): React.JSX.Element | null {
  const navigate = useNavigate();
  const { data: status } = useAccountStatus();
  const text = query.trim();
  const wanted = enabled && text !== '' && status?.state === 'signed-in' && !status.needsSignIn;
  const boards = useQuery({
    queryKey: queryKeys.boards,
    queryFn: async () => {
      const answer = await transport.request<{ items: BoardSummary[] }>('/boards');
      if (!answer.ok) throw new Error(answer.problem.detail);
      return answer.value.items.filter((board) => board.access !== 'name');
    },
    enabled: wanted,
    staleTime: 60_000,
    retry: false,
    meta: { silentLoading: true },
  });
  if (!wanted) return null;

  const go = (to: string) => () => {
    onDone();
    navigate(to);
  };
  return (
    <CommandPrimitive.Group heading="Boards" className={groupClass}>
      {(boards.data ?? []).map((board) => (
        <CommandPrimitive.Item
          key={board.id}
          value={`board ${board.name} ${board.teamName} board-${board.id}`}
          className={itemClass}
          onSelect={go(`/boards/${board.id}`)}
        >
          <SquareKanban className={iconClass} />
          <span className="min-w-0 flex-1 truncate">{board.name}</span>
          {board.visibility === 'private' && <Lock className="h-3 w-3 text-muted-foreground" />}
          <span className="truncate text-xs text-muted-foreground">{board.teamName}</span>
        </CommandPrimitive.Item>
      ))}
      <CommandPrimitive.Item
        value="my work assigned cards tasks boards"
        className={itemClass}
        onSelect={go('/boards/work')}
      >
        <ListChecks className={iconClass} />
        My work
      </CommandPrimitive.Item>
      <CommandPrimitive.Item
        // What was typed is in the value, so this row is there for any words.
        value={`search cards ${text}`}
        className={itemClass}
        onSelect={go(`/boards/search?q=${encodeURIComponent(text)}`)}
      >
        <Search className={iconClass} />
        <span className="truncate">Search cards for "{text}"</span>
      </CommandPrimitive.Item>
    </CommandPrimitive.Group>
  );
}
