import { MANAGE_METHODS } from '@runova/protocol';
import { describe, expect, it, vi } from 'vitest';
import {
  ATTACH_IDLE_MS,
  attachMethods,
  MAX_ATTACHMENT,
  type ManageAttachDeps,
} from './attachMethods';

const phone = (key: string) => ({ phone: { key, name: 'Runova app', scopes: [] } });

function setup(change: Partial<ManageAttachDeps> = {}) {
  const files = new Map<string, Buffer>();
  const removed: string[] = [];
  let now = 1_000;
  const deps: ManageAttachDeps = {
    shell: () => 'bash',
    platform: 'linux',
    now: () => now,
    create: async (name) => {
      const path = `/data/phone files/${files.size}/${name}`;
      files.set(path, Buffer.alloc(0));
      return path;
    },
    append: async (path, bytes) => {
      files.set(path, Buffer.concat([files.get(path) ?? Buffer.alloc(0), bytes]));
    },
    remove: async (path) => {
      removed.push(path);
      files.delete(path);
    },
    ...change,
  };
  const calls = attachMethods(deps);
  return {
    files,
    removed,
    pass: (ms: number) => {
      now += ms;
    },
    open: (params: unknown, key = 'k') =>
      Promise.resolve().then(() => calls['terminals.attachOpen'](params, phone(key))) as Promise<{
        attachId: string;
      }>,
    write: (params: unknown, key = 'k') =>
      Promise.resolve().then(() => calls['terminals.attachWrite'](params, phone(key))) as Promise<{
        received: number;
        text: string | null;
      }>,
  };
}

const b64 = (text: string) => Buffer.from(text).toString('base64');

describe('a file from a phone for a terminal', () => {
  it('arrives in parts and answers with what to type for it', async () => {
    const { files, open, write } = setup();
    const { attachId } = await open({ sessionId: 's1', name: 'shot.png', size: 6 });

    await expect(write({ attachId, offset: 0, data: b64('abcd') })).resolves.toEqual({
      received: 4,
      text: null,
    });
    await expect(write({ attachId, offset: 4, data: b64('ef') })).resolves.toEqual({
      received: 6,
      text: "'/data/phone files/0/shot.png'",
    });

    expect([...files.values()].map(String)).toEqual(['abcdef']);
  });

  it('takes an empty file', async () => {
    const { open, write } = setup();
    const { attachId } = await open({ sessionId: 's1', name: 'empty.txt', size: 0 });

    const done = await write({ attachId, offset: 0, data: '' });

    expect(done.text).toContain('empty.txt');
  });

  it.each([
    ["a'; rm -rf ~ #.png", 'a-rm-rf-.png'],
    ['$(whoami)\n`id`.txt', 'whoami-id-.txt'],
    ['../../.ssh/authorized_keys', 'authorized_keys'],
    ['..\\..\\evil.bat', 'evil.bat'],
    ['...', 'file'],
    ['CON.txt', 'file-CON.txt'],
    ['Résumé 2026.pdf', 'Résumé-2026.pdf'],
  ])('keeps only what is safe of the name %j', async (name, kept) => {
    const create = vi.fn(async (safe: string) => `/d/${safe}`);
    const { open } = setup({ create });

    await open({ sessionId: 's1', name, size: 1 });

    expect(create).toHaveBeenCalledWith(kept);
  });

  it('shortens a very long name and keeps its ending', async () => {
    const create = vi.fn(async (safe: string) => `/d/${safe}`);
    const { open } = setup({ create });

    await open({ sessionId: 's1', name: `${'x'.repeat(400)}.jpeg`, size: 1 });

    const kept = create.mock.calls[0][0];
    expect(kept.length).toBeLessThanOrEqual(100);
    expect(kept.endsWith('.jpeg')).toBe(true);
  });

  it.each([
    [{ name: 'a', size: 1 }],
    [{ sessionId: 's1', size: 1 }],
    [{ sessionId: 's1', name: '', size: 1 }],
    [{ sessionId: 's1', name: 'a', size: -1 }],
    [{ sessionId: 's1', name: 'a', size: 1.5 }],
    [{ sessionId: 's1', name: 'a', size: MAX_ATTACHMENT + 1 }],
    [null],
  ])('turns down %j', async (params) => {
    await expect(setup().open(params)).rejects.toMatchObject({ code: 'bad-params' });
  });

  it('turns down a part that is out of place or past the end, and keeps the rest', async () => {
    const { files, open, write } = setup();
    const { attachId } = await open({ sessionId: 's1', name: 'a.txt', size: 4 });
    await write({ attachId, offset: 0, data: b64('ab') });

    for (const bad of [
      { attachId, offset: 0, data: b64('ab') },
      { attachId, offset: 3, data: b64('d') },
      { attachId, offset: 2, data: b64('cde') },
      { attachId, offset: 2, data: '' },
      { attachId, offset: 2, data: 'not base64!' },
      { attachId, offset: 2 },
    ]) {
      await expect(write(bad)).rejects.toMatchObject({ code: 'bad-params' });
    }
    await write({ attachId, offset: 2, data: b64('cd') });

    expect([...files.values()].map(String)).toEqual(['abcd']);
  });

  it('belongs to the phone that opened it', async () => {
    const { open, write } = setup();
    const { attachId } = await open({ sessionId: 's1', name: 'a.txt', size: 1 }, 'mine');

    await expect(write({ attachId, offset: 0, data: b64('a') }, 'other')).rejects.toMatchObject({
      code: 'failed',
    });
  });

  it('is over once it has arrived', async () => {
    const { open, write } = setup();
    const { attachId } = await open({ sessionId: 's1', name: 'a.txt', size: 1 });
    await write({ attachId, offset: 0, data: b64('a') });

    await expect(write({ attachId, offset: 1, data: '' })).rejects.toMatchObject({
      code: 'failed',
    });
  });

  it('drops half a file nobody finished', async () => {
    const { files, open, write, pass } = setup();
    const first = await open({ sessionId: 's1', name: 'a.txt', size: 2 });
    await write({ attachId: first.attachId, offset: 0, data: b64('a') });
    pass(ATTACH_IDLE_MS + 1);

    await open({ sessionId: 's1', name: 'b.txt', size: 1 });

    expect([...files.keys()].some((path) => path.endsWith('a.txt'))).toBe(false);
    await expect(
      write({ attachId: first.attachId, offset: 1, data: b64('b') }),
    ).rejects.toMatchObject({ code: 'failed' });
  });

  it('says when the computer could not keep the file, and leaves nothing behind', async () => {
    const { removed, open, write } = setup({
      append: async () => {
        throw new Error('ENOSPC');
      },
    });
    const { attachId } = await open({ sessionId: 's1', name: 'a.txt', size: 1 });

    await expect(write({ attachId, offset: 0, data: b64('a') })).rejects.toMatchObject({
      code: 'failed',
    });

    expect(removed).toHaveLength(1);
  });

  it('needs the terminal scope, and is one line in the audit log rather than one per part', () => {
    expect(MANAGE_METHODS['terminals.attachOpen']).toEqual({ scope: 'terminal', risk: 'write' });
    expect(MANAGE_METHODS['terminals.attachWrite']).toEqual({
      scope: 'terminal',
      risk: 'write',
      audited: false,
    });
  });
});
