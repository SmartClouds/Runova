/** The sections of a project's details page, in a module light enough for plain helpers. */

export const PROJECT_SECTION_IDS = [
  'overview',
  'blueprint',
  'prompts',
  'git',
  'usage',
  'review',
  'security',
  'packages',
  'docker',
  // Monitoring of the project's health endpoints (E22).
  'monitoring',
  // The FTP and SFTP sites attached to the project (E23).
  'deploy',
  // The project's videos and the folder they are kept in (E31).
  'studio',
  // Only shown for a project linked to a WordPress site (E21).
  'wordpress',
  // Old links: the schedule now lives under Prompts, and the page redirects there.
  'schedule',
  'terminal',
  'bootstrap',
  'skills',
  'mcp',
  'hooks',
  'environments',
  'config',
  // What the project weighs and the folders it can rebuild (E49).
  'cleanup',
] as const;

export type ProjectSectionId = (typeof PROJECT_SECTION_IDS)[number];

export const PROJECT_SECTION_ID_SET: ReadonlySet<string> = new Set(PROJECT_SECTION_IDS);

export function isProjectSectionId(value: string | null): value is ProjectSectionId {
  return value !== null && PROJECT_SECTION_ID_SET.has(value);
}

/**
 * The sections a project's page does not show: WordPress until the project is linked to a site,
 * Review until diffray is installed, and Schedule, an old address that now opens Prompts.
 */
export function hiddenProjectSections(
  project: { wordpress?: unknown },
  diffrayInstalled: boolean,
): Set<ProjectSectionId> {
  const hidden = new Set<ProjectSectionId>(['schedule']);
  if (!project.wordpress) hidden.add('wordpress');
  if (!diffrayInstalled) hidden.add('review');
  return hidden;
}
