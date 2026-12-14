import {
  type DraftDto,
  type DraftFileDto,
  type DraftRequest,
  type MailClient,
  MailProblem,
  type SendStateDto,
  wordsOf,
} from '@runova/mail-ui';
import { isBlank, splitText, type Writing, wholeText } from './answer';
import { hidePictures, showPictures } from './letter';

/** `conflict`: another device was faster. `gone`: it was sent or thrown away there. */
export type SaveState = 'saved' | 'waiting' | 'saving' | 'failed' | 'conflict' | 'gone';

export interface Draft {
  writing: Writing;
  version: number;
  files: DraftFileDto[];
  /** The server does not have it like this yet. */
  isUnsaved?: boolean;
}

const PAUSE_MS = 1_200;
const RETRY_MS = 10_000;
const UNSAVED = 'runova-mail-unsaved';

interface Unsaved extends Draft {
  id: string;
  /** Whose it is, so the next one who signs in here does not find it. */
  me: string;
}

function allUnsaved(): Unsaved[] {
  try {
    const found = JSON.parse(localStorage.getItem(UNSAVED) ?? '[]');
    return Array.isArray(found) ? found : [];
  } catch {
    return [];
  }
}

/** The last letter somebody wrote that never reached the server, from before a reload. */
export const unsavedOf = (me: string): Unsaved | null =>
  allUnsaved()
    .filter((letter) => letter.me === me)
    .at(-1) ?? null;

const unsavedBut = (id: string): Unsaved[] => allUnsaved().filter((letter) => letter.id !== id);

function keepUnsaved(letters: Unsaved[]): void {
  try {
    if (letters.length === 0) localStorage.removeItem(UNSAVED);
    else localStorage.setItem(UNSAVED, JSON.stringify(letters));
  } catch {
    // A browser that keeps nothing still has the copy on the server a moment later.
  }
}

/** A saved draft as the editor has it. */
export function draftOf(saved: DraftDto): Draft {
  const { version, files, html, from, to, cc, bcc, subject, answersId, isForward } = saved;
  const text = splitText(showPictures(html, saved.id, files));
  const writing = { from: from.address, to, cc, bcc, subject, answersId, isForward, ...text };
  return { writing, version, files };
}

/**
 * Saves one draft while somebody writes it (E162): a moment after each change, one save at a time, and
 * never over a version it has not seen. What is not saved yet is also kept in this browser.
 */
export class DraftKeeper {
  state: SaveState = 'saved';
  /** Why it is not saved. */
  problem: string | null = null;
  files: DraftFileDto[];
  onChange: () => void = () => undefined;

  private writing: Writing;
  private version: number;
  private saved: string;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | null = null;
  /** How a new letter began, before anybody touched it. */
  private readonly untouched: string | null;
  private hasOwnFiles = false;

  constructor(
    private readonly client: MailClient,
    readonly id: string,
    draft: Draft,
    private readonly me: string,
  ) {
    this.writing = draft.writing;
    this.version = draft.version;
    this.files = draft.files;
    this.saved = draft.isUnsaved ? '' : JSON.stringify(this.writing);
    this.untouched = this.isNew && !draft.isUnsaved ? this.saved : null;
    if (draft.isUnsaved) this.keepHere();
  }

  get isNew(): boolean {
    return this.version === 0;
  }

  change(writing: Writing): void {
    this.writing = writing;
    if (!this.isDirty() || this.state === 'gone') return;
    this.keepHere();
    if (this.state === 'conflict') return;
    this.become('waiting');
    this.after(PAUSE_MS);
  }

  /** Throws when it cannot be saved. */
  async save(evenIfSame = false): Promise<void> {
    clearTimeout(this.timer);
    while (this.running) await this.running.catch(() => undefined);
    if (this.state === 'conflict' || this.state === 'gone')
      throw new Error(this.problem ?? 'The draft was changed on another device.');
    if (!this.isDirty() && !evenIfSame) return;
    this.running = this.put().finally(() => {
      this.running = null;
    });
    await this.running;
  }

  async addFile(file: File, isInline = false): Promise<DraftFileDto> {
    // A file belongs to a draft, so there has to be one.
    await this.save(this.isNew);
    const about = { name: file.name, type: file.type, ...(isInline && { inline: true }) };
    const added = await this.client.upload<DraftFileDto>(
      `/mail/drafts/${this.id}/files`,
      file,
      about,
    );
    this.hasOwnFiles = true;
    this.have([...this.files, added]);
    return added;
  }

  /** The files of the letter it passes on, or the pictures of the one it quotes. */
  async copyFiles(messageId: string, picturesOnly: boolean): Promise<void> {
    await this.save(this.isNew);
    const route = `/mail/drafts/${this.id}/files/copy`;
    const copied = await this.client.post<DraftFileDto[]>(route, { messageId, picturesOnly });
    this.have([...this.files, ...copied]);
  }

  async removeFile(index: number): Promise<void> {
    await this.client.delete(`/mail/drafts/${this.id}/files/${index}`);
    this.have(this.files.filter((file) => file.index !== index));
  }

  async send(how: { undoSeconds: number; at?: number }): Promise<SendStateDto> {
    await this.save(this.isNew);
    await this.tidy();
    const route = `/mail/drafts/${this.id}/send`;
    const sent = await this.client.post<SendStateDto>(route, { version: this.version, ...how });
    this.forgetHere();
    return sent;
  }

  async discard(): Promise<void> {
    clearTimeout(this.timer);
    while (this.running) await this.running.catch(() => undefined);
    this.forgetHere();
    if (!this.isNew) await this.client.delete(`/mail/drafts/${this.id}`);
    this.become('gone');
  }

  /** Saves what is not saved. One that nobody wrote anything in is not kept. */
  async close(): Promise<void> {
    const { to, cc, bcc, subject, html, quote } = this.writing;
    const isUntouched = JSON.stringify(this.writing) === this.untouched && !this.hasOwnFiles;
    const isEmpty =
      to.length + cc.length + bcc.length + this.files.length === 0 &&
      subject.trim() === '' &&
      quote === null &&
      isBlank(html);
    if (isUntouched || isEmpty) await this.discard();
    else await this.save();
    clearTimeout(this.timer);
  }

  /** Saves this one over the one of the other device. */
  async keepMine(): Promise<void> {
    const theirs = await this.client.get<DraftDto>(`/mail/drafts/${this.id}`);
    this.version = theirs.version;
    this.files = theirs.files;
    this.become('waiting');
    await this.save(true);
  }

  async takeTheirs(): Promise<Writing> {
    const draft = draftOf(await this.client.get<DraftDto>(`/mail/drafts/${this.id}`));
    this.writing = draft.writing;
    this.version = draft.version;
    this.files = draft.files;
    this.saved = JSON.stringify(draft.writing);
    this.forgetHere();
    this.become('saved');
    return draft.writing;
  }

  /** Takes the pictures out whose place in the text is gone. */
  private async tidy(): Promise<void> {
    const html = hidePictures(wholeText(this.writing), this.id, this.files);
    for (const { inline, contentId, index } of this.files) {
      if (inline && contentId && !html.includes(`cid:${contentId}`)) await this.removeFile(index);
    }
  }

  private isDirty(): boolean {
    return JSON.stringify(this.writing) !== this.saved;
  }

  private async put(): Promise<void> {
    const writing = this.writing;
    this.become('saving');
    const { quote, ...rest } = writing;
    const html = hidePictures(wholeText({ html: rest.html, quote }), this.id, this.files);
    const request: DraftRequest = { ...rest, html, version: this.version };
    try {
      const { version } = await this.client.put<DraftDto>(`/mail/drafts/${this.id}`, request);
      this.version = version;
      this.saved = JSON.stringify(writing);
      // More was typed meanwhile, and that has its own turn.
      if (this.isDirty()) {
        this.keepHere();
        this.become('waiting');
        this.after(PAUSE_MS);
      } else {
        this.forgetHere();
        this.become('saved');
      }
    } catch (error) {
      const slug = error instanceof MailProblem ? error.slug : '';
      const state =
        slug === 'conflict'
          ? 'conflict'
          : slug === 'not-found' || slug === 'already-sent'
            ? 'gone'
            : 'failed';
      this.become(state, wordsOf(error));
      const isWorthAnother =
        error instanceof MailProblem && (error.status === 0 || error.status >= 500);
      if (state === 'failed' && isWorthAnother) this.after(RETRY_MS);
      throw error;
    }
  }

  private after(pause: number): void {
    clearTimeout(this.timer);
    // The state says what went wrong.
    this.timer = setTimeout(() => void this.save().catch(() => undefined), pause);
  }

  private become(state: SaveState, problem: string | null = null): void {
    this.state = state;
    this.problem = problem;
    this.onChange();
  }

  private have(files: DraftFileDto[]): void {
    this.files = files;
    this.onChange();
  }

  private keepHere(): void {
    const { id, me, writing, version, files } = this;
    keepUnsaved([...unsavedBut(id), { id, me, writing, version, files }]);
  }

  /** Takes it out of this browser, once its words are safe somewhere else. */
  forgetHere(): void {
    keepUnsaved(unsavedBut(this.id));
  }
}
