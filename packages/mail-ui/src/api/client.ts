/** One request, as a browser's fetch or the desktop app's bridge carries it. */
export interface MailRequest {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** From the root of the server, with the query. */
  path: string;
  json?: unknown;
  file?: Blob;
  /** The answer is a file, to be saved under this name. A refusal still comes back as one. */
  saveAs?: string;
  signal?: AbortSignal;
}

/** Throws when nothing answers. `body` is the parsed JSON, or text when it is none. */
export type Transport = (request: MailRequest) => Promise<{ status: number; body: unknown }>;

export type Query = Record<string, string | number | boolean | null | undefined>;

/** Something that works today and would stop. The server names it, and takes a yes to its `kind`. */
export interface Conflict {
  kind: string;
  details: string[];
}

const PREFIX = '/api/v1';
const TYPES = 'https://runovahq.com/problems/';

/** What the server refused, in its own words, or why there is no answer. */
export class MailProblem extends Error {
  override readonly name = 'MailProblem';

  constructor(
    /** The last part of the problem's type, or `no-answer` and `unknown`. */
    readonly slug: string,
    readonly status: number,
    message: string,
    private readonly extra: Record<string, unknown> = {},
    /** The person was asked for the password and closed the question. */
    readonly isCancelled = false,
  ) {
    super(message);
  }

  get conflicts(): Conflict[] {
    return (this.extra.conflicts as Conflict[] | undefined) ?? [];
  }

  /** When signing in is possible again, after too many wrong tries. */
  get retryAt(): number | undefined {
    return this.extra.retryAt as number | undefined;
  }

  /** What is wrong with one field of the request. */
  field(name: string): string | undefined {
    return (this.extra.errors as Record<string, string[]> | undefined)?.[name]?.[0];
  }
}

/** Words for any error. */
export const wordsOf = (error: unknown): string =>
  error instanceof Error ? error.message : 'Something went wrong.';

const path = (route: string, query?: Query): string => {
  const asked = new URLSearchParams();
  for (const [name, value] of Object.entries(query ?? {})) {
    if (value !== null && value !== undefined && value !== '') asked.set(name, String(value));
  }
  const text = asked.toString();
  return `${PREFIX}${route}${text && `?${text}`}`;
};

function problemFrom(status: number, body: unknown): MailProblem {
  if (body && typeof body === 'object' && 'type' in body && String(body.type).startsWith(TYPES)) {
    const { type, title, detail, ...extra } = body as Record<string, unknown>;
    return new MailProblem(
      String(type).slice(TYPES.length),
      status,
      String(detail ?? title ?? 'Something went wrong.'),
      extra,
    );
  }
  return new MailProblem(
    'unknown',
    status,
    status >= 500
      ? `The mail server cannot be reached right now (${status}). Try again in a moment.`
      : `The mail server gave an answer that makes no sense (${status}).`,
  );
}

/**
 * Talks to one mail server (E160). It knows how the server asks for the password again and what a
 * sign-in that ended looks like, so no screen has to.
 */
export class MailClient {
  /** Asks the person for the password. False when they do not want to. */
  onPasswordNeeded: () => Promise<boolean> = async () => false;
  onSignedOut: () => void = () => undefined;
  onPasswordOwed: () => void = () => undefined;

  /** The question that is open now, for everything that waits for it. */
  private asking: Promise<boolean> | null = null;

  constructor(
    /** Which server, so what was read from two of them is kept apart. */
    readonly id: string,
    private readonly transport: Transport,
  ) {}

  get<T>(route: string, query?: Query, signal?: AbortSignal): Promise<T> {
    return this.send<T>({ method: 'GET', path: path(route, query), ...(signal && { signal }) });
  }

  post<T = void>(route: string, json?: unknown): Promise<T> {
    return this.change<T>('POST', route, json);
  }

  put<T = void>(route: string, json?: unknown): Promise<T> {
    return this.change<T>('PUT', route, json);
  }

  patch<T = void>(route: string, json?: unknown): Promise<T> {
    return this.change<T>('PATCH', route, json);
  }

  delete<T = void>(route: string, query?: Query): Promise<T> {
    return this.send<T>({ method: 'DELETE', path: path(route, query) });
  }

  upload<T>(route: string, file: Blob, query?: Query): Promise<T> {
    return this.send<T>({ method: 'POST', path: path(route, query), file });
  }

  /** Saves a file of the server on this computer. */
  save(route: string, name: string): Promise<void> {
    return this.send<void>({ method: 'GET', path: path(route), saveAs: name });
  }

  private change<T>(method: MailRequest['method'], route: string, json: unknown): Promise<T> {
    return this.send<T>({ method, path: path(route), ...(json !== undefined && { json }) });
  }

  private async send<T>(request: MailRequest): Promise<T> {
    try {
      return await this.once<T>(request);
    } catch (error) {
      if (!(error instanceof MailProblem) || error.slug !== 'step-up-required') throw error;
      this.asking ??= this.onPasswordNeeded().finally(() => {
        this.asking = null;
      });
      if (!(await this.asking))
        throw new MailProblem(error.slug, error.status, error.message, {}, true);
      return await this.once<T>(request);
    }
  }

  private async once<T>(request: MailRequest): Promise<T> {
    let answer: Awaited<ReturnType<Transport>>;
    try {
      answer = await this.transport(request);
    } catch (error) {
      if (request.signal && (error as Error).name === 'AbortError') throw error;
      throw new MailProblem(
        'no-answer',
        0,
        'The mail server does not answer. Check the connection.',
      );
    }
    if (answer.status >= 200 && answer.status < 300) return answer.body as T;
    const problem = problemFrom(answer.status, answer.body);
    if (problem.slug === 'unauthorized') this.onSignedOut();
    if (problem.slug === 'password-change-required') this.onPasswordOwed();
    throw problem;
  }
}
