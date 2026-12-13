import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tempDir, writeTree } from '../../test/main/fixtures';
import { claudeTrusts } from './claudeTrust';

function home(config: unknown): string {
  const dir = tempDir();
  writeTree(dir, { '.claude.json': typeof config === 'string' ? config : JSON.stringify(config) });
  return dir;
}

const trusted = { hasTrustDialogAccepted: true };

describe('claudeTrusts', () => {
  const project = join(tempDir(), 'shop');
  const slashed = project.replaceAll('\\', '/');

  it('knows a project, however its path is written', async () => {
    expect(await claudeTrusts(project, home({ projects: { [project]: trusted } }))).toBe(true);
    expect(await claudeTrusts(project, home({ projects: { [slashed]: trusted } }))).toBe(true);
  });

  it('counts a folder around the project, and not one that only starts the same', async () => {
    const around = join(project, '..');
    expect(await claudeTrusts(project, home({ projects: { [around]: trusted } }))).toBe(true);
    expect(await claudeTrusts(project, home({ projects: { [`${project}-2`]: trusted } }))).toBe(
      false,
    );
  });

  it('says no for a project it has not been told to trust', async () => {
    expect(await claudeTrusts(project, home({ projects: {} }))).toBe(false);
    const asked = { projects: { [project]: { hasTrustDialogAccepted: false } } };
    expect(await claudeTrusts(project, home(asked))).toBe(false);
  });

  it('says nothing when it can not tell', async () => {
    expect(await claudeTrusts(project, tempDir())).toBeNull();
    expect(await claudeTrusts(project, home('{ broken'))).toBeNull();
    expect(await claudeTrusts(project, home({ other: 1 }))).toBeNull();
  });
});
