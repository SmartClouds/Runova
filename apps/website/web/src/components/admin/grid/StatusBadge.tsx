import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

export type Tone = 'success' | 'info' | 'warning' | 'danger' | 'neutral';

const TONES: Record<Tone, string> = {
  success: 'border-success/30 bg-success/10 text-success',
  info: 'border-severity-info/30 bg-severity-info/10 text-severity-info',
  warning: 'border-warning/30 bg-warning/10 text-warning',
  danger: 'border-destructive/30 bg-destructive/10 text-destructive',
  neutral: 'bg-muted/40 text-muted-foreground',
};

/** A status as a pill. The words and the icon carry it, so the color is never needed. */
export function StatusBadge({
  tone,
  icon: Icon,
  children,
}: {
  tone: Tone;
  icon: LucideIcon;
  children: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 font-medium text-xs',
        TONES[tone],
      )}
    >
      <Icon className="size-3 shrink-0" aria-hidden="true" />
      {children}
    </span>
  );
}
