import {
  Blocks,
  Bolt,
  Bug,
  Database,
  File,
  FileCog,
  FolderKanban,
  Key,
  Monitor,
  Send,
  SettingsIcon,
  Sparkles,
  TerminalSquare,
} from '@/components/icons';

export type Glyph = typeof File;

/** The glyph of each shareable collection, so a long mixed list scans by kind at a glance. */
const KIND_ICON: Record<string, Glyph> = {
  projects: FolderKanban,
  environments: FileCog,
  'ssh-servers': TerminalSquare,
  'rdp-servers': Monitor,
  'database-connections': Database,
  'vault-entries': Key,
  'health-targets': Bolt,
  'api-collections': Send,
  'error-tracking': Bug,
  'prompt-templates': Sparkles,
  blueprints: Blocks,
  settings: SettingsIcon,
};

export const iconOf = (collection: string): Glyph => KIND_ICON[collection] ?? File;

/**
 * A quiet tint for each kind's icon tile in the team's shared list. Green stays the app's own
 * colour for actions, so kinds take the other hues, at low strength.
 */
const KIND_TINT: Record<string, string> = {
  projects: 'bg-sky-500/10 text-sky-600 dark:bg-sky-400/10 dark:text-sky-300',
  environments: 'bg-teal-500/10 text-teal-600 dark:bg-teal-400/10 dark:text-teal-300',
  'ssh-servers': 'bg-cyan-500/10 text-cyan-600 dark:bg-cyan-400/10 dark:text-cyan-300',
  'rdp-servers': 'bg-indigo-500/10 text-indigo-600 dark:bg-indigo-400/10 dark:text-indigo-300',
  'database-connections': 'bg-blue-500/10 text-blue-600 dark:bg-blue-400/10 dark:text-blue-300',
  'vault-entries': 'bg-amber-500/10 text-amber-600 dark:bg-amber-400/10 dark:text-amber-300',
  'health-targets': 'bg-yellow-500/10 text-yellow-600 dark:bg-yellow-400/10 dark:text-yellow-300',
  'api-collections': 'bg-violet-500/10 text-violet-600 dark:bg-violet-400/10 dark:text-violet-300',
  'error-tracking': 'bg-rose-500/10 text-rose-600 dark:bg-rose-400/10 dark:text-rose-300',
  'prompt-templates':
    'bg-fuchsia-500/10 text-fuchsia-600 dark:bg-fuchsia-400/10 dark:text-fuchsia-300',
  blueprints: 'bg-orange-500/10 text-orange-600 dark:bg-orange-400/10 dark:text-orange-300',
  settings: 'bg-slate-500/10 text-slate-600 dark:bg-slate-400/10 dark:text-slate-300',
};

export const tintOf = (collection: string): string =>
  KIND_TINT[collection] ?? 'bg-foreground/[0.06] text-muted-foreground';
