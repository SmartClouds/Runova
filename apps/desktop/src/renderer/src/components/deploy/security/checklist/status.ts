import type { ChecklistStatus } from '@shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import { CircleCheck, CircleQuestion, CircleX, TriangleAlert } from '@/components/icons';

/** How a checklist status looks: its mark, its chip's tone and the tile behind the mark. */

export const STATUS_ICON = {
  pass: CircleCheck,
  warn: TriangleAlert,
  fail: CircleX,
  unknown: CircleQuestion,
} as const satisfies Record<ChecklistStatus, unknown>;

export const STATUS_TONE = {
  pass: 'success',
  warn: 'warning',
  fail: 'destructive',
  unknown: 'neutral',
} as const satisfies Record<ChecklistStatus, string>;

/** The status mark's tile, tinted like its chip. */
export const STATUS_TILE = {
  pass: 'bg-success/12 text-success',
  warn: 'bg-warning/12 text-warning',
  fail: 'bg-destructive/12 text-destructive',
  unknown: 'bg-foreground/[0.06] text-muted-foreground',
} as const satisfies Record<ChecklistStatus, string>;

/** An ignored item or container reads faded, and says so in words too. */
export const IGNORED_FADE = 'opacity-60';
