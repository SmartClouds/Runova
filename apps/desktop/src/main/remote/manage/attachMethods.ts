import { randomUUID } from 'node:crypto';
import { quoteForTyping, shellKindFor } from '@runova/core';
import type { ManageAttachOpened, ManageAttachWritten } from '@runova/protocol';
import { ManageError, type ManageMethods } from './session';

/** Files a phone puts next to what it types into a terminal, kept here and typed as their paths. */
export interface ManageAttachDeps {
  shell(sessionId: string): string;
  platform: NodeJS.Platform;
  now(): number;
  /** Makes an empty file with this name, which is safe to use as one, and returns its path. */
  create(name: string): Promise<string>;
  append(path: string, bytes: Uint8Array): Promise<void>;
  remove(path: string): Promise<void>;
}

/** The same as an image pasted on the desktop. */
export const MAX_ATTACHMENT = 25 * 1024 * 1024;
export const ATTACH_IDLE_MS = 10 * 60_000;
const MAX_PART = 1024 * 1024;
const MAX_NAME = 80;
const MAX_OPEN = 32;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const DEVICE_NAME = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

interface Arriving {
  phone: string;
  sessionId: string;
  path: string;
  size: number;
  received: number;
  usedAt: number;
}

/** Letters, digits, dots and dashes only: the name ends up on a command line and in a prompt. */
function safeName(name: string): string {
  const last = name.normalize('NFC').split(/[/\\]/).pop() ?? '';
  const plain = last
    .replace(/[^\p{L}\p{M}\p{N}._]+/gu, '-')
    .replace(/^[-.]+/, '')
    .replace(/[-.]+$/, '');
  if (plain === '') return 'file';
  const named = DEVICE_NAME.test(plain) ? `file-${plain}` : plain;
  if (named.length <= MAX_NAME) return named;
  const ending = /\.[^.]{1,10}$/.exec(named)?.[0] ?? '';
  // Not half of a character that takes two.
  const stem = named.slice(0, MAX_NAME - ending.length).replace(/[\ud800-\udbff]$/, '');
  return stem + ending;
}

function field(params: unknown, name: string): unknown {
  return (params as Record<string, unknown> | null | undefined)?.[name];
}

function text(params: unknown, name: string, say: string, limit: number): string {
  const value = field(params, name);
  if (typeof value !== 'string' || value === '' || value.length > limit) {
    throw new ManageError('bad-params', say);
  }
  return value;
}

function wholeNumber(params: unknown, name: string, most: number, say: string): number {
  const value = field(params, name);
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > most) {
    throw new ManageError('bad-params', say);
  }
  return value;
}

export function attachMethods(deps: ManageAttachDeps): ManageMethods['calls'] {
  const arriving = new Map<string, Arriving>();

  function drop(id: string, one: Arriving): void {
    arriving.delete(id);
    void deps.remove(one.path).catch(() => undefined);
  }

  function sweep(): void {
    const oldest = deps.now() - ATTACH_IDLE_MS;
    for (const [id, one] of arriving) if (one.usedAt < oldest) drop(id, one);
  }

  return {
    'terminals.attachOpen': async (params, { phone }): Promise<ManageAttachOpened> => {
      const sessionId = text(params, 'sessionId', 'Say which terminal.', 256);
      const name = text(params, 'name', 'Say what the file is called.', 1024);
      const size = wholeNumber(params, 'size', MAX_ATTACHMENT, 'That file is too large to attach.');
      sweep();
      if (arriving.size >= MAX_OPEN) {
        throw new ManageError('busy', 'Too many files are on their way. Try again in a moment.');
      }
      const path = await deps.create(safeName(name)).catch(() => {
        throw new ManageError('failed', 'This computer could not keep the file.');
      });
      const attachId = randomUUID();
      arriving.set(attachId, {
        phone: phone.key,
        sessionId,
        path,
        size,
        received: 0,
        usedAt: deps.now(),
      });
      return { attachId };
    },

    'terminals.attachWrite': async (params, { phone }): Promise<ManageAttachWritten> => {
      const id = text(params, 'attachId', 'Say which file.', 64);
      const one = arriving.get(id);
      if (!one || one.phone !== phone.key) {
        throw new ManageError('failed', 'That file stopped halfway. Attach it again.');
      }
      const say = 'That part of the file is not valid.';
      const offset = wholeNumber(params, 'offset', one.size, say);
      const data = field(params, 'data');
      if (typeof data !== 'string' || data.length > Math.ceil(MAX_PART / 3) * 4) {
        throw new ManageError('bad-params', say);
      }
      const bytes = BASE64.test(data) ? Buffer.from(data, 'base64') : null;
      const fits = bytes && offset === one.received && offset + bytes.length <= one.size;
      if (!fits || (bytes.length === 0 && one.size > 0)) throw new ManageError('bad-params', say);
      // Counted before it is written, so the same part sent twice at once is turned down.
      one.received += bytes.length;
      one.usedAt = deps.now();
      try {
        await deps.append(one.path, bytes);
      } catch {
        drop(id, one);
        throw new ManageError('failed', 'This computer could not keep the file.');
      }
      if (one.received < one.size) return { received: one.received, text: null };
      arriving.delete(id);
      const kind = shellKindFor(deps.shell(one.sessionId), deps.platform);
      return { received: one.received, text: quoteForTyping(one.path, kind) };
    },
  };
}
