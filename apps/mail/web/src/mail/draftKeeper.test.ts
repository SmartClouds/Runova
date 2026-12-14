import { MailClient, type MailRequest } from '@runova/mail-ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Writing } from './answer';
import { DraftKeeper, unsavedOf } from './draftKeeper';
import { fileUrl } from './letter';

const writing = (change: Partial<Writing> = {}): Writing => ({
  from: 'sam@example.com',
  to: [],
  cc: [],
  bcc: [],
  subject: '',
  html: '<p></p>',
  quote: null,
  answersId: null,
  isForward: false,
  ...change,
});

/** A server that keeps one draft, as the real one does. */
class Server {
  version = 0;
  html = '';
  files: object[] = [];
  requests: MailRequest[] = [];
  /** Answers of this kind instead of the real ones, until it is empty. */
  refuse: (number | string)[] = [];
  /** Happens while a draft is on its way here, once. */
  during: () => void = () => undefined;
  readonly client = new MailClient('test', async (request) => this.answer(request));

  private async answer(request: MailRequest) {
    this.requests.push(request);
    const refused = this.refuse.shift();
    if (refused === 0) throw new Error('offline');
    const problem = (slug: string, status: number) => ({
      status,
      body: { type: `https://runovahq.com/problems/${slug}`, detail: slug },
    });
    if (typeof refused === 'string') return problem(refused, 409);
    const { method, path, json } = request;
    const route = path.split('/').slice(6).join('/');
    const ok = (body: unknown) => ({ status: 200, body });
    if (method === 'PUT') {
      const sent = json as { version: number; html: string };
      if (sent.version !== this.version) return problem('conflict', 409);
      this.version++;
      this.during();
      this.during = () => undefined;
      this.html = sent.html;
      return ok(this.draft());
    }
    if (method === 'GET') return ok(this.draft());
    if (route.startsWith('files?')) {
      const index = this.files.length;
      const isInline = route.includes('inline=true');
      const contentId = isInline ? `p${index}@x` : null;
      const file = { index, fileName: 'a.png', contentId, inline: isInline };
      this.files.push(file);
      return ok(file);
    }
    if (route === 'files/copy') return ok([]);
    if (route === 'send') return ok({ id: 'd', sendState: 'scheduled', sendAt: 5 });
    if (method === 'DELETE' && route.startsWith('files/')) this.files = [];
    return { status: 204, body: undefined };
  }

  draft = () => ({ ...writing(), version: this.version, html: this.html, files: this.files });
  sent = (method: string) => this.requests.filter((one) => one.method === method);
}

let server: Server;
const keep = (start = writing(), version = 0) =>
  new DraftKeeper(server.client, 'd', { writing: start, version, files: [] }, 'sam');

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  server = new Server();
});
afterEach(() => vi.useRealTimers());

describe('a draft', () => {
  it('is saved when somebody pauses, and only when something changed', async () => {
    const draft = keep();
    draft.change(writing());
    await vi.advanceTimersByTimeAsync(5_000);
    expect(server.requests).toHaveLength(0);

    draft.change(writing({ subject: 'L' }));
    draft.change(writing({ subject: 'Lunch' }));
    expect(draft.state).toBe('waiting');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(server.sent('PUT').map(({ json }) => (json as { subject: string }).subject)).toEqual([
      'Lunch',
    ]);
    expect(draft.state).toBe('saved');
  });

  it('goes on from the version it has, also when more is typed while it saves', async () => {
    const draft = keep();
    draft.change(writing({ subject: 'One' }));
    server.during = () => draft.change(writing({ subject: 'Two' }));
    await Promise.all([draft.save(), draft.save()]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(server.version).toBe(2);
    expect(draft.state).toBe('saved');
  });

  it('is kept on this computer while the server is away, and tried again', async () => {
    server.refuse = [0];
    const draft = keep();
    draft.change(writing({ subject: 'Lunch' }));
    expect(unsavedOf('sam')?.writing.subject).toBe('Lunch');
    await vi.advanceTimersByTimeAsync(3_000);
    expect(draft.state).toBe('failed');
    expect(unsavedOf('sam')?.id).toBe('d');
    // Nobody else who signs in here gets to see it.
    expect(unsavedOf('kim')).toBeNull();

    await vi.advanceTimersByTimeAsync(15_000);
    expect(draft.state).toBe('saved');
    expect(unsavedOf('sam')).toBeNull();
  });

  it('is not written over a newer one, until somebody says which', async () => {
    const draft = keep(writing(), 0);
    server.version = 3;
    draft.change(writing({ subject: 'Mine' }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(draft.state).toBe('conflict');
    expect(server.sent('PUT')).toHaveLength(1);

    await draft.keepMine();
    expect(draft.state).toBe('saved');
    expect(server.version).toBe(4);
  });

  it('can be given up for the one of the other device', async () => {
    const draft = keep();
    server.version = 3;
    server.html = '<p>Theirs</p>';
    draft.change(writing({ html: '<p>Mine</p>' }));
    await draft.save().catch(() => undefined);
    expect((await draft.takeTheirs()).html).toBe('<p>Theirs</p>');
    expect(draft.state).toBe('saved');
    expect(unsavedOf('sam')).toBeNull();
  });

  it('is there before its files are, and names the pictures of its text', async () => {
    const draft = keep();
    const file = await draft.addFile(new File(['x'], 'a.png', { type: 'image/png' }), true);
    expect(server.sent('PUT')).toHaveLength(1);
    expect(server.sent('POST')[0]?.path).toContain('name=a.png&type=image%2Fpng&inline=true');
    draft.change(writing({ html: `<img src="${fileUrl('d', file.index, true)}">` }));
    await draft.save();
    expect(server.html).toBe('<img src="cid:p0@x">');
    await draft.removeFile(file.index);
    expect(draft.files).toEqual([]);
  });

  it('goes out as it was seen last', async () => {
    const draft = keep();
    draft.change(writing({ subject: 'Lunch' }));
    await draft.send({ undoSeconds: 10 });
    expect(server.sent('POST')[0]?.json).toEqual({ version: 1, undoSeconds: 10 });
    expect(unsavedOf('sam')).toBeNull();
  });

  it('does not go out when it could not be saved', async () => {
    server.refuse = [0];
    const draft = keep();
    draft.change(writing({ subject: 'Lunch' }));
    await expect(draft.send({ undoSeconds: 0 })).rejects.toThrow('does not answer');
    expect(server.sent('POST')).toHaveLength(0);
  });

  it('leaves nothing behind when nothing was written', async () => {
    const draft = keep();
    await draft.close();
    expect(server.requests).toHaveLength(0);

    const tried = keep();
    tried.change(writing({ subject: 'Lunch' }));
    await tried.save();
    tried.change(writing());
    await tried.close();
    expect(server.sent('DELETE')).toHaveLength(1);
  });

  it('leaves nothing behind of an answer that nobody began to write', async () => {
    const answer = writing({ subject: 'Re: Lunch', quote: '<p>Shall we?</p>' });
    const draft = keep(answer);
    await draft.copyFiles('m1', true);
    await draft.close();
    expect(server.sent('DELETE')).toHaveLength(1);

    const written = keep(answer);
    written.change({ ...answer, html: '<p>Yes</p>' });
    await written.close().catch(() => undefined);
    expect(server.sent('DELETE')).toHaveLength(1);
  });

  it('goes out without a picture that was taken out of the text', async () => {
    const draft = keep();
    const kept = await draft.addFile(new File(['x'], 'a.png'), true);
    const gone = await draft.addFile(new File(['x'], 'b.png'), true);
    draft.change(writing({ html: `<img src="${fileUrl('d', kept.index, true)}">` }));
    await draft.send({ undoSeconds: 0 });
    expect(server.sent('DELETE').map(({ path }) => path)).toEqual([
      `/api/v1/mail/drafts/d/files/${gone.index}`,
    ]);
  });

  it('is saved when it is closed', async () => {
    const draft = keep();
    draft.change(writing({ subject: 'Lunch' }));
    await draft.close();
    expect(server.version).toBe(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.sent('PUT')).toHaveLength(1);
  });

  it('is kept on this computer next to another one, which does not take its place', async () => {
    server.refuse = [0, 0, 0, 0];
    keep().change(writing({ subject: 'Lunch' }));
    const other = new DraftKeeper(
      server.client,
      'e',
      { writing: writing(), version: 0, files: [] },
      'sam',
    );
    other.change(writing({ subject: 'Dinner' }));
    expect(unsavedOf('sam')?.writing.subject).toBe('Dinner');

    await other.discard();

    expect(unsavedOf('sam')?.writing.subject).toBe('Lunch');
  });

  it('that came back unsaved is tried until it is saved, and kept here until then', async () => {
    server.refuse = [0];
    const draft = new DraftKeeper(
      server.client,
      'd',
      { writing: writing({ subject: 'Lost' }), version: 0, files: [], isUnsaved: true },
      'sam',
    );
    expect(unsavedOf('sam')?.writing.subject).toBe('Lost');
    await expect(draft.save()).rejects.toThrow();
    server.refuse = [0];
    await expect(draft.close()).rejects.toThrow();
    expect(unsavedOf('sam')?.writing.subject).toBe('Lost');

    await draft.save();

    expect(draft.state).toBe('saved');
    expect(unsavedOf('sam')).toBeNull();
  });

  it('is none when what the browser kept makes no sense', () => {
    localStorage.setItem('runova-mail-unsaved', '{broken');
    expect(unsavedOf('sam')).toBeNull();
  });
});
