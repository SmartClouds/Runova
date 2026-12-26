import type { SecurityScannerId, SecurityScanRecord, SecuritySeverity } from '@runova/core';
import { getSecurityScanner, SECURITY_SEVERITIES, SECURITY_SEVERITY_LABEL } from '@runova/core';
import { useMemo } from 'react';
import { Filter } from '@/components/icons';
import { FOOTER_HAIRLINE, GLASS_CARD } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useProjectUiState } from '@/hooks/useProjectUiState';
import { cn } from '@/lib/utils';
import { FindingRow, SEVERITY_BADGE } from './FindingRow';
import { IncompleteHeader, isIncomplete, VerdictHeader } from './ReportHeader';
import { ScannerRuns } from './ScannerRuns';

/**
 * The report. Same order as the skills audit report (components/skills/SkillAuditReport.tsx):
 * what it comes to, then the findings grouped worst-first. How each scanner got on closes it,
 * unless none of them finished, and then that is the whole report.
 */

/** How many findings to render per severity group before making the user ask for the rest. */
const GROUP_RENDER_CAP = 50;

export function SecurityReport({
  record,
  onRetry,
}: {
  record: SecurityScanRecord;
  /** Runs the same scanners again. Offered when the scan came to nothing. */
  onRetry?: () => void;
}): React.JSX.Element {
  const [severityFilter, setSeverityFilter] = useProjectUiState<SecuritySeverity[]>(
    'security.severity',
    [],
  );
  const [scannerFilter, setScannerFilter] = useProjectUiState<SecurityScannerId[]>(
    'security.scannerFilter',
    [],
  );
  const [search, setSearch] = useProjectUiState('security.search', '');
  const [expanded, setExpanded] = useProjectUiState<SecuritySeverity[]>('security.expanded', []);

  const total = record.findings.length;

  const scannersWithFindings = useMemo(
    () => [...new Set(record.findings.map((f) => f.scannerId))],
    [record.findings],
  );

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return record.findings.filter((finding) => {
      if (severityFilter.length > 0 && !severityFilter.includes(finding.severity)) return false;
      if (scannerFilter.length > 0 && !scannerFilter.includes(finding.scannerId)) return false;
      if (!needle) return true;
      return (
        (finding.file ?? '').toLowerCase().includes(needle) ||
        finding.title.toLowerCase().includes(needle) ||
        finding.ruleId.toLowerCase().includes(needle)
      );
    });
  }, [record.findings, severityFilter, scannerFilter, search]);

  const hasFilters = severityFilter.length > 0 || scannerFilter.length > 0 || search.trim() !== '';

  if (isIncomplete(record)) {
    return (
      <section aria-label="Scan report" className={cn(GLASS_CARD, 'overflow-hidden')}>
        <IncompleteHeader record={record} onRetry={onRetry} />
        <div className={FOOTER_HAIRLINE}>
          <ScannerRuns runs={record.runs} />
        </div>
      </section>
    );
  }

  return (
    <section aria-label="Scan report" className="space-y-4">
      <div className={cn(GLASS_CARD, 'overflow-hidden')}>
        <VerdictHeader record={record} />
      </div>

      {total > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-2 rounded-xl bg-foreground/[0.03] p-2.5 ring-1 ring-inset ring-foreground/[0.07]">
            <Filter className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            {SECURITY_SEVERITIES.filter((s) => record.counts[s] > 0).map((severity) => (
              <FilterChip
                key={severity}
                active={severityFilter.includes(severity)}
                onClick={() =>
                  setSeverityFilter((current) =>
                    current.includes(severity)
                      ? current.filter((s) => s !== severity)
                      : [...current, severity],
                  )
                }
              >
                <span
                  className={cn('h-1.5 w-1.5 rounded-full', SEVERITY_BADGE[severity].dot)}
                  aria-hidden
                />
                {SECURITY_SEVERITY_LABEL[severity]} {record.counts[severity]}
              </FilterChip>
            ))}
            <span className="mx-1 h-4 w-px bg-border" aria-hidden />
            {scannersWithFindings.map((scannerId) => (
              <FilterChip
                key={scannerId}
                active={scannerFilter.includes(scannerId)}
                onClick={() =>
                  setScannerFilter((current) =>
                    current.includes(scannerId)
                      ? current.filter((s) => s !== scannerId)
                      : [...current, scannerId],
                  )
                }
              >
                {getSecurityScanner(scannerId)?.name ?? scannerId}
              </FilterChip>
            ))}
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Filter by file or rule..."
              className="h-7 w-48 text-xs"
            />
            {hasFilters && (
              <Button
                variant="ghost"
                size="sm"
                className="px-2.5"
                onClick={() => {
                  setSeverityFilter([]);
                  setScannerFilter([]);
                  setSearch('');
                }}
              >
                Clear
              </Button>
            )}
          </div>

          {filtered.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing matches those filters.</p>
          ) : (
            <div className="space-y-4">
              {SECURITY_SEVERITIES.map((severity) => {
                const group = filtered.filter((f) => f.severity === severity);
                if (group.length === 0) return null;
                const isExpanded = expanded.includes(severity);
                const shown = isExpanded ? group : group.slice(0, GROUP_RENDER_CAP);

                return (
                  <div key={severity} className="space-y-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={cn('h-2 w-2 rounded-full', SEVERITY_BADGE[severity].dot)}
                        aria-hidden
                      />
                      <p className="text-sm font-medium text-foreground">
                        {SECURITY_SEVERITY_LABEL[severity]}
                        <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                          {group.length}
                        </span>
                      </p>
                    </div>
                    <div className="space-y-2">
                      {shown.map((finding) => (
                        <FindingRow key={finding.id} finding={finding} />
                      ))}
                    </div>
                    {group.length > shown.length && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setExpanded((current) => [...current, severity])}
                      >
                        Show the other {group.length - shown.length}
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {record.runs.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-medium text-foreground">Scanners</h3>
          <div className={cn(GLASS_CARD, 'overflow-hidden')}>
            <ScannerRuns runs={record.runs} />
          </div>
        </div>
      )}
    </section>
  );
}

function FilterChip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-[11px] font-medium ring-1 ring-inset transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        active
          ? 'bg-primary/15 text-foreground ring-primary/50'
          : 'text-muted-foreground ring-foreground/[0.12] hover:text-foreground hover:ring-foreground/25',
      )}
    >
      {children}
    </button>
  );
}
