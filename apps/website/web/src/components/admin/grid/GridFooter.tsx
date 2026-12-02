import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { type ReactNode, useId } from 'react';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';
import { SimpleTooltip, TooltipProvider } from '@/components/ui/tooltip';
import { PAGE_SIZES } from './useListState';

// The buttons at either end are aria-disabled, not disabled, so focus stays on them.
const EDGE = 'size-8 aria-disabled:cursor-not-allowed aria-disabled:opacity-50';

/** Past this many pages, picking one beats stepping to it. */
const PICK_FROM = 4;

function PageButton({
  label,
  target,
  page,
  onPage,
  children,
}: {
  label: string;
  target: number;
  page: number;
  onPage: (page: number) => void;
  children: ReactNode;
}) {
  const off = target === page;
  return (
    <SimpleTooltip label={label}>
      <Button
        type="button"
        variant="outline"
        size="icon"
        className={EDGE}
        aria-label={label}
        aria-disabled={off}
        onClick={() => !off && onPage(target)}
      >
        {children}
      </Button>
    </SimpleTooltip>
  );
}

interface GridFooterProps {
  page: number;
  pageSize: number;
  /** The rows on this page. */
  count: number;
  totalItems: number;
  totalPages: number;
  pageSizes?: readonly number[];
  onPage: (page: number) => void;
  onPageSize: (pageSize: number) => void;
}

/** Where the list is: the rows shown of how many, the page size and the way to other pages. */
export function GridFooter({
  page,
  pageSize,
  count,
  totalItems,
  totalPages,
  pageSizes = PAGE_SIZES,
  onPage,
  onPageSize,
}: GridFooterProps) {
  const sizeId = useId();
  const pickId = useId();
  if (totalItems === 0) return null;
  const from = (page - 1) * pageSize + 1;
  const last = Math.max(1, totalPages);

  return (
    <TooltipProvider>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-2 text-sm md:sticky md:bottom-0 md:z-10 md:bg-background">
        <p className="text-muted-foreground tabular-nums">
          {count > 0 && `Showing ${from}-${from + count - 1} of ${totalItems}`}
        </p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          {totalItems > pageSizes[0] && (
            <div className="flex items-center gap-2">
              <label htmlFor={sizeId} className="text-muted-foreground">
                Per page
              </label>
              <NativeSelect
                id={sizeId}
                className="h-8 w-20"
                value={pageSize}
                onChange={(event) => onPageSize(Number(event.target.value))}
              >
                {pageSizes.map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}
          {totalPages > 1 && (
            <nav aria-label="Pages" className="flex flex-wrap items-center gap-1">
              <PageButton label="First page" target={1} page={page} onPage={onPage}>
                <ChevronsLeft aria-hidden="true" />
              </PageButton>
              <PageButton
                label="Previous page"
                target={Math.max(1, page - 1)}
                page={page}
                onPage={onPage}
              >
                <ChevronLeft aria-hidden="true" />
              </PageButton>
              <span className="px-2 tabular-nums">{`Page ${page} of ${totalPages}`}</span>
              <PageButton
                label="Next page"
                target={Math.min(last, page + 1)}
                page={page}
                onPage={onPage}
              >
                <ChevronRight aria-hidden="true" />
              </PageButton>
              <PageButton label="Last page" target={last} page={page} onPage={onPage}>
                <ChevronsRight aria-hidden="true" />
              </PageButton>
              {totalPages >= PICK_FROM && (
                <div className="ms-2 flex items-center gap-2">
                  <label htmlFor={pickId} className="text-muted-foreground">
                    Go to page
                  </label>
                  <NativeSelect
                    id={pickId}
                    className="h-8 w-20"
                    value={Math.min(page, last)}
                    onChange={(event) => onPage(Number(event.target.value))}
                  >
                    {Array.from({ length: totalPages }, (_, index) => index + 1).map((each) => (
                      <option key={each} value={each}>
                        {each}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
              )}
            </nav>
          )}
        </div>
      </div>
    </TooltipProvider>
  );
}
