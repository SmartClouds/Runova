import { type ForgeKind, forgeWords } from '@runova/core';
import { Github, Gitlab } from '@/components/icons';
import { cn } from '@/lib/utils';

/**
 * The mark of the host a repository is on. GitLab's keeps its orange unless `plain`, since it is
 * what tells the two apart at a glance in a list that mixes them.
 */
export function ForgeIcon({
  kind,
  className,
  plain = false,
  label = false,
}: {
  kind: ForgeKind;
  className?: string;
  plain?: boolean;
  /** Says the host's name to screen readers, where nothing next to the icon does. */
  label?: boolean;
}): React.JSX.Element {
  const Icon = kind === 'gitlab' ? Gitlab : Github;
  const named = label
    ? { role: 'img', 'aria-label': forgeWords(kind).name, 'aria-hidden': undefined }
    : {};
  return (
    <Icon className={cn(kind === 'gitlab' && !plain && 'text-gitlab', className)} {...named} />
  );
}
