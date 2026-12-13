import { CircleCheckBig, Search, SquareKanban } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

const PAGES: {
  page: 'boards' | 'work' | 'search';
  href: string;
  label: string;
  icon: ReactNode;
}[] = [
  { page: 'boards', href: '/account/boards', label: 'Boards', icon: <SquareKanban /> },
  { page: 'work', href: '/account/boards/work', label: 'My work', icon: <CircleCheckBig /> },
  { page: 'search', href: '/account/boards/search', label: 'Search', icon: <Search /> },
];

/** Between every board, what is yours on them, and finding a card. */
export function BoardsNav({ page }: { page: 'boards' | 'work' | 'search' }) {
  return (
    <nav
      aria-label="Boards"
      className="mb-6 flex w-fit max-w-full gap-0.5 overflow-x-auto rounded-full bg-foreground/[0.05] p-1 [scrollbar-width:none]"
    >
      {PAGES.map((each) => (
        <a
          key={each.page}
          href={each.href}
          aria-current={each.page === page ? 'page' : undefined}
          className={cn(
            'flex h-8 shrink-0 items-center gap-2 rounded-full px-3.5 font-medium text-sm transition-colors duration-[120ms] [&_svg]:size-4',
            each.page === page
              ? 'bg-foreground/[0.12] text-foreground'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {each.icon}
          {each.label}
        </a>
      ))}
    </nav>
  );
}
