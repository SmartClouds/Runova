import type { SecurityScanRecord } from '@runova/core';
import { SECURITY_VERDICT_LABEL } from '@runova/core';
import { useState } from 'react';
import { ChevronDown, History } from '@/components/icons';
import { GLASS_CARD } from '@/components/pageKit';
import { cn } from '@/lib/utils';
import { isIncomplete, scanTime } from './ReportHeader';
import { SecurityReport } from './SecurityReport';
import { findingsLabel } from './scanText';

/**
 * The last report while a new scan runs. Left open under the live rows it reads as that scan's
 * result, so it folds down to one line that says which scan it is from.
 */
export function PreviousReport({ record }: { record: SecurityScanRecord }): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const outcome = isIncomplete(record)
    ? 'Did not finish'
    : `${SECURITY_VERDICT_LABEL[record.verdict]}, ${findingsLabel(record.findings.length).toLowerCase()}`;
  return (
    <div className="space-y-4">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className={cn(
          GLASS_CARD,
          'flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-left text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        )}
      >
        <History aria-hidden className="h-3.5 w-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate">
          <span className="font-medium text-foreground">Previous scan</span>
          {` · ${outcome} · ${scanTime(record.createdAt)}`}
        </span>
        <span className="hidden shrink-0 sm:inline">{open ? 'Hide report' : 'Show report'}</span>
        <ChevronDown
          aria-hidden
          className={cn(
            'h-3.5 w-3.5 shrink-0 transition-transform duration-200 motion-reduce:transition-none',
            open && 'rotate-180',
          )}
        />
      </button>
      {open && <SecurityReport record={record} />}
    </div>
  );
}
