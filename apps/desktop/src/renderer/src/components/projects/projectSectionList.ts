import {
  Bell,
  Blocks,
  ChartColumn,
  Clapperboard,
  CloudUpload,
  Docker,
  File,
  FileCog,
  GitBranch,
  GitPullRequest,
  HardDrive,
  HeartPulse,
  History,
  Key,
  Package,
  Plug,
  Route,
  Shield,
  TerminalSquare,
  Wand2,
} from '@/components/icons';
import { WordPressSectionIcon } from '@/components/projects/wordpress/WordPressSectionIcon';
import type { ProjectSectionId } from '@/lib/projectSections';

/*
 * The project page's sections with their labels and icons, kept apart from the page chrome so the
 * command palette and the Projects page can list them without loading the page itself.
 */

export interface ProjectSection {
  id: ProjectSectionId;
  label: string;
  icon: typeof File;
  group: 'work' | 'setup';
}

/** The page's sections in nav order, shared by every picker that opens a project on one. */
export const PROJECT_SECTIONS: readonly ProjectSection[] = [
  { id: 'overview', label: 'Overview', icon: File, group: 'work' },
  { id: 'blueprint', label: 'Blueprint', icon: Route, group: 'work' },
  { id: 'prompts', label: 'Prompts', icon: History, group: 'work' },
  { id: 'git', label: 'Git', icon: GitBranch, group: 'work' },
  { id: 'usage', label: 'Usage', icon: ChartColumn, group: 'work' },
  { id: 'review', label: 'Review', icon: GitPullRequest, group: 'work' },
  { id: 'security', label: 'Security', icon: Shield, group: 'work' },
  { id: 'packages', label: 'Packages', icon: Package, group: 'work' },
  { id: 'docker', label: 'Docker', icon: Docker, group: 'work' },
  { id: 'monitoring', label: 'Monitoring', icon: HeartPulse, group: 'work' },
  { id: 'deploy', label: 'Deploy', icon: CloudUpload, group: 'work' },
  { id: 'studio', label: 'Studio', icon: Clapperboard, group: 'work' },
  { id: 'wordpress', label: 'WordPress', icon: WordPressSectionIcon, group: 'work' },
  { id: 'terminal', label: 'Terminal', icon: TerminalSquare, group: 'work' },
  { id: 'bootstrap', label: 'Bootstrap', icon: Wand2, group: 'setup' },
  { id: 'skills', label: 'Skills', icon: Blocks, group: 'setup' },
  { id: 'mcp', label: 'MCP', icon: Plug, group: 'setup' },
  { id: 'hooks', label: 'Hooks', icon: Bell, group: 'setup' },
  { id: 'environments', label: 'Environments', icon: Key, group: 'setup' },
  { id: 'config', label: 'Config', icon: FileCog, group: 'setup' },
  { id: 'cleanup', label: 'Cleanup', icon: HardDrive, group: 'setup' },
];
