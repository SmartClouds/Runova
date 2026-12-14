import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserTransport } from './transport';

const answers = (body: BodyInit | null, status = 200) => {
  const fetched = vi.fn<typeof fetch>(async () => new Response(body, { status }));
  vi.stubGlobal('fetch', fetched);
  return fetched;
};

describe('requests of the browser', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends JSON and reads it', async () => {
    const fetched = answers('{"a":1}');

    expect(await browserTransport({ method: 'POST', path: '/api/v1/x', json: { b: 2 } })).toEqual({
      status: 200,
      body: { a: 1 },
    });
    expect(fetched).toHaveBeenCalledWith(
      '/api/v1/x',
      expect.objectContaining({
        method: 'POST',
        body: '{"b":2}',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
      }),
    );
  });

  it('takes an empty answer, and one that is no JSON', async () => {
    answers(null, 204);
    expect(await browserTransport({ method: 'DELETE', path: '/x' })).toEqual({ status: 204 });
    answers('<h1>Bad gateway</h1>', 502);
    expect(await browserTransport({ method: 'GET', path: '/x' })).toEqual({
      status: 502,
      body: '<h1>Bad gateway</h1>',
    });
  });

  it('saves a file under its name, but not a refusal', async () => {
    const clicked: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push(this.download);
    });
    URL.createObjectURL = () => 'blob:x';
    URL.revokeObjectURL = () => undefined;

    answers('bytes');
    await browserTransport({ method: 'GET', path: '/x', saveAs: 'a.rmb' });
    answers('{"type":"x"}', 403);
    const refused = await browserTransport({ method: 'GET', path: '/x', saveAs: 'b.rmb' });

    expect(clicked).toEqual(['a.rmb']);
    expect(refused).toEqual({ status: 403, body: { type: 'x' } });
  });
});
