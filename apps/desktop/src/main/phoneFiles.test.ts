import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

let userData = '';
vi.mock('electron', () => ({ app: { getPath: () => userData } }));

import { appendPhoneFile, createPhoneFile, removePhoneFile } from './phoneFiles';

beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'phone-files-'));
});
afterEach(() => rmSync(userData, { recursive: true, force: true }));

it('keeps two files of one name apart, each under its own name', async () => {
  const one = await createPhoneFile('shot.png');
  const two = await createPhoneFile('shot.png');
  await appendPhoneFile(one, Buffer.from('a'));
  await appendPhoneFile(one, Buffer.from('b'));

  expect(one).not.toBe(two);
  expect(basename(two)).toBe('shot.png');
  expect(readFileSync(one, 'utf8')).toBe('ab');
  expect(readFileSync(two, 'utf8')).toBe('');
});

it('removes a file with the folder made for it', async () => {
  const path = await createPhoneFile('a.txt');

  await removePhoneFile(path);

  expect(existsSync(dirname(path))).toBe(false);
});

it('sweeps what is older than a week when a new one comes', async () => {
  const old = await createPhoneFile('old.txt');
  const recent = await createPhoneFile('recent.txt');
  const longAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
  utimesSync(dirname(old), longAgo, longAgo);

  await createPhoneFile('new.txt');

  await vi.waitFor(() => expect(existsSync(old)).toBe(false));
  expect(existsSync(recent)).toBe(true);
});
