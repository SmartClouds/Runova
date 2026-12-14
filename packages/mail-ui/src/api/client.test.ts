import { describe, expect, it, vi } from 'vitest';
import { MailClient, MailProblem, type MailRequest, type Transport, wordsOf } from './client';

const problem = (slug: string, status: number, more: Record<string, unknown> = {}) => ({
  status,
  body: {
    type: `https://runovahq.com/problems/${slug}`,
    title: 'A title',
    status,
    detail: 'What went wrong.',
    ...more,
  },
});

/** A server that answers each request with the next of these. */
function talking(...answers: (Awaited<ReturnType<Transport>> | Error | DOMException)[]) {
  const requests: MailRequest[] = [];
  const transport: Transport = async (request) => {
    requests.push(request);
    const answer = answers.shift() ?? { status: 204, body: undefined };
    if (!('status' in answer)) throw answer;
    return answer;
  };
  const client = new MailClient('here', transport);
  return { client, requests };
}

const noop = (): void => undefined;

describe('the client of the mail API', () => {
  it('asks and answers', async () => {
    const { client, requests } = talking({ status: 200, body: { name: 'a' } });

    const answer = await client.post<{ name: string }>('/admin/domains', { name: 'a' });

    expect(answer).toEqual({ name: 'a' });
    expect(requests).toEqual([
      { method: 'POST', path: '/api/v1/admin/domains', json: { name: 'a' } },
    ]);
  });

  it('puts what is asked for into the address safely, and leaves out what is not set', async () => {
    const { client, requests } = talking();

    await client.get('/admin/people', {
      search: 'a&b=c #1',
      after: null,
      limit: 50,
      empty: '',
      none: undefined,
    });

    expect(requests[0]?.path).toBe('/api/v1/admin/people?search=a%26b%3Dc+%231&limit=50');
  });

  it('says what the server said', async () => {
    const { client } = talking(
      problem('in-use', 409, { conflicts: [{ kind: 'mx', details: ['mx.example.com'] }] }),
      problem('validation-failed', 400, { errors: { name: ['Too long.'] } }),
    );

    const taken = await client.post('/x').catch((error: unknown) => error);
    const wrong = await client.post('/x').catch((error: unknown) => error);

    expect(taken).toBeInstanceOf(MailProblem);
    expect(taken).toMatchObject({
      slug: 'in-use',
      status: 409,
      message: 'What went wrong.',
      conflicts: [{ kind: 'mx', details: ['mx.example.com'] }],
    });
    expect((wrong as MailProblem).field('name')).toBe('Too long.');
    expect((wrong as MailProblem).field('email')).toBeUndefined();
  });

  it('says so when there is no answer, or one that is not from the mail server', async () => {
    const { client } = talking(new TypeError('Failed to fetch'), {
      status: 502,
      body: '<html>Bad gateway</html>',
    });

    const away = await client.get('/me').catch((error: unknown) => error);
    const odd = await client.get('/me').catch((error: unknown) => error);

    expect(away).toMatchObject({ slug: 'no-answer', status: 0 });
    expect((away as Error).message).toContain('does not answer');
    expect(odd).toMatchObject({ slug: 'unknown', status: 502 });
    expect((odd as Error).message).not.toContain('<html>');
  });

  it('has words for a refusal without any', async () => {
    const type = 'https://runovahq.com/problems/conflict';
    const { client } = talking(
      { status: 409, body: { type, title: 'It changed.' } },
      { status: 409, body: { type } },
    );

    const titled = await client.get('/me').catch((error: MailProblem) => error);
    expect(titled).toMatchObject({ message: 'It changed.', conflicts: [] });
    await expect(client.get('/me')).rejects.toThrow('Something went wrong.');
    expect(wordsOf('not an error')).toBe('Something went wrong.');
  });

  it('needs nobody to listen', async () => {
    const { client } = talking(
      problem('step-up-required', 403),
      problem('unauthorized', 401),
      problem('password-change-required', 403),
    );

    await expect(client.post('/admin/backups/key')).rejects.toMatchObject({ isCancelled: true });
    await expect(client.get('/me')).rejects.toMatchObject({ slug: 'unauthorized' });
    await expect(client.get('/me')).rejects.toMatchObject({ slug: 'password-change-required' });
  });

  it('is quiet about a request somebody stopped', async () => {
    const stopped = new DOMException('Stopped', 'AbortError');
    const { client } = talking(stopped);

    await expect(client.get('/me', undefined, new AbortController().signal)).rejects.toBe(stopped);
  });

  it('asks for the password once and then does it', async () => {
    const { client, requests } = talking(
      problem('step-up-required', 403),
      problem('step-up-required', 403),
      { status: 204, body: undefined },
      { status: 204, body: undefined },
    );
    let typed: (right: boolean) => void = noop;
    const ask = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          typed = resolve;
        }),
    );
    client.onPasswordNeeded = ask;

    const both = Promise.all([client.delete('/a'), client.delete('/b')]);
    await vi.waitFor(() => expect(ask).toHaveBeenCalled());
    await vi.waitFor(() => expect(requests).toHaveLength(2));
    typed(true);
    await both;

    expect(ask).toHaveBeenCalledTimes(1);
    expect(requests.map((r) => r.path)).toEqual([
      '/api/v1/a',
      '/api/v1/b',
      '/api/v1/a',
      '/api/v1/b',
    ]);
  });

  it('gives up when nobody types it', async () => {
    const { client, requests } = talking(
      problem('step-up-required', 403),
      problem('step-up-required', 403),
    );
    client.onPasswordNeeded = async () => false;

    const error = await client.delete('/a').catch((caught: unknown) => caught);

    expect(error).toMatchObject({ slug: 'step-up-required' });
    expect((error as MailProblem).isCancelled).toBe(true);
    expect(requests).toHaveLength(1);
  });

  it('does not ask for ever when the server goes on asking', async () => {
    const { client, requests } = talking(
      problem('step-up-required', 403),
      problem('step-up-required', 403),
    );
    client.onPasswordNeeded = async () => true;

    await expect(client.delete('/a')).rejects.toMatchObject({
      slug: 'step-up-required',
      isCancelled: false,
    });
    expect(requests).toHaveLength(2);
  });

  it('tells when the sign-in has ended, but not for a wrong password', async () => {
    const { client } = talking(problem('invalid-credentials', 401), problem('unauthorized', 401));
    const ended = vi.fn();
    client.onSignedOut = ended;

    await client.post('/auth/sign-in').catch(noop);
    expect(ended).not.toHaveBeenCalled();
    await client.get('/me').catch(noop);
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('tells when a new password is owed', async () => {
    const { client } = talking(problem('password-change-required', 403));
    const owed = vi.fn();
    client.onPasswordOwed = owed;

    await client.get('/admin/people').catch(noop);

    expect(owed).toHaveBeenCalledTimes(1);
  });

  it('saves a file, and asks for the password for that as well', async () => {
    const { client, requests } = talking(problem('step-up-required', 403));
    client.onPasswordNeeded = async () => true;

    await client.save('/admin/backups/a.rmb', 'a.rmb');

    const asked = { method: 'GET', path: '/api/v1/admin/backups/a.rmb', saveAs: 'a.rmb' };
    expect(requests).toEqual([asked, asked]);
  });

  it('sends a file as it is', async () => {
    const { client, requests } = talking({ status: 200, body: {} });
    const file = new Blob(['x']);

    await client.upload('/mail/drafts/1/files', file, { name: 'a b.txt' });

    expect(requests[0]).toEqual({
      method: 'POST',
      path: '/api/v1/mail/drafts/1/files?name=a+b.txt',
      file,
    });
  });
});
