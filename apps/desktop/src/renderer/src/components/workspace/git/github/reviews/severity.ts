import { REVIEW_SEVERITIES, type ReviewSeverity } from '@runova/core';
import type { ChipTone } from '@/components/pageKit';

/** How each severity looks: the chip's tone and the colour of the card's edge. */
export const SEVERITY_TONE: Record<ReviewSeverity, ChipTone> = {
  blocker: 'destructive',
  major: 'warning',
  minor: 'primary',
  nit: 'neutral',
};

export const SEVERITY_EDGE: Record<ReviewSeverity, string> = {
  blocker: 'bg-destructive',
  major: 'bg-warning',
  minor: 'bg-primary',
  nit: 'bg-muted-foreground/40',
};

/** The worst first, keeping the CLI's order within a severity. */
export function bySeverity<T extends { severity: ReviewSeverity }>(items: T[]): T[] {
  return [...items].sort(
    (a, b) => REVIEW_SEVERITIES.indexOf(a.severity) - REVIEW_SEVERITIES.indexOf(b.severity),
  );
}
