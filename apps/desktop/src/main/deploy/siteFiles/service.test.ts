import { describe, expect, it } from 'vitest';
import type { ICoreHub } from '../../../shared/deploy/protocol/generated/TypedSignalR.Client/Runova.ServerCore.Contracts';
import { FakeCore } from '../../../shared/deploy/testing/fakeCore';
import { DeploySiteFiles, OLDER_CORE } from './service';

/**
 * A website's changed files (T032) through the fake core: reading the last check, starting one,
 * a file's preview, marking paths as expected with the form's reason check first, and a core from
 * before this feature turned into a sentence with the way out.
 */

const NOW = Date.UTC(2026, 11, 8, 10, 0);

function setup(roles = ['owner']) {
  const core = new FakeCore(() => NOW);
  core.roles = roles;
  const files = new DeploySiteFiles({
    links: { call: (_id, work) => work(core.connect() as unknown as ICoreHub) },
    roles: () => roles,
  });
  core.siteFiles.report('shop', [
    {
      source: 'disk',
      kind: 'added',
      path: 'files/uploads/x.php',
      script: true,
      linkOutside: false,
    },
    {
      source: 'disk',
      kind: 'added',
      path: 'files/uploads/a.jpg',
      script: false,
      linkOutside: false,
    },
  ]);
  return { core, files };
}

describe('DeploySiteFiles', () => {
  it('reads the last check as any role', async () => {
    const { files } = setup(['viewer']);

    const status = await files.status({ serverId: 'srv', siteId: 'shop' });

    expect(status.release).toBe(3);
    expect(status.changes.map((change) => change.path)).toEqual([
      'files/uploads/x.php',
      'files/uploads/a.jpg',
    ]);
  });

  it('starts a check as an Operator', async () => {
    const { core, files } = setup(['operator']);

    const job = await files.check({ serverId: 'srv', siteId: 'shop' });

    expect(job.kind).toBe('fileCheck');
    expect(job.resource).toBe('site:shop');
    expect(core.siteFiles.checks).toEqual(['shop']);
  });

  it('refuses a missing reason without a call, then marks with the trimmed one', async () => {
    const { core, files } = setup(['admin']);
    const items = [{ source: 'disk' as const, path: 'files/uploads', folder: true }];

    expect(await files.expect({ serverId: 'srv', siteId: 'shop', items, reason: '  ' })).toEqual({
      problems: ['Say why these files are expected.'],
    });
    expect(core.siteFiles.status('shop').expected).toEqual([]);

    const marked = await files.expect({
      serverId: 'srv',
      siteId: 'shop',
      items,
      reason: ' Customer photos. ',
    });

    expect(marked.problems).toEqual([]);
    expect(marked.files?.expected.map((e) => [e.path, e.reason])).toEqual([
      ['files/uploads', 'Customer photos.'],
    ]);
    // A folder never hides a new script.
    expect(marked.files?.changes.map((change) => change.path)).toEqual(['files/uploads/x.php']);
  });

  it('refuses no paths or too many without a call', async () => {
    const { files } = setup(['admin']);

    const none = await files.expect({ serverId: 'srv', siteId: 'shop', items: [], reason: 'Why' });

    expect(none.problems).toEqual(['Pick between 1 and 500 paths.']);
  });

  it('previews a listed file and lets an expectation go', async () => {
    const { core, files } = setup(['admin']);
    core.siteFiles.previews.set('shop:files/uploads/x.php', {
      path: 'files/uploads/x.php',
      size: 5,
      binary: false,
      truncated: false,
      text: '<?php',
      originalKept: false,
    });

    const preview = await files.preview({
      serverId: 'srv',
      siteId: 'shop',
      source: 'disk',
      path: 'files/uploads/x.php',
    });
    const marked = await files.expect({
      serverId: 'srv',
      siteId: 'shop',
      items: [{ source: 'disk', path: 'files/uploads/a.jpg', folder: false }],
      reason: 'Photo',
    });
    const after = await files.unexpect({
      serverId: 'srv',
      siteId: 'shop',
      expectationId: marked.files!.expected[0].id,
    });

    expect(preview.text).toBe('<?php');
    expect(after.expected).toEqual([]);
  });

  it('keeps a Viewer from reading a file', async () => {
    const { files } = setup(['viewer']);

    await expect(
      files.preview({
        serverId: 'srv',
        siteId: 'shop',
        source: 'disk',
        path: 'files/uploads/x.php',
      }),
    ).rejects.toThrow();
  });

  it('says to update a core from before the file check', async () => {
    const { core, files } = setup();
    core.siteFilesMissing = true;

    await expect(files.status({ serverId: 'srv', siteId: 'shop' })).rejects.toThrow(OLDER_CORE);
  });
});
