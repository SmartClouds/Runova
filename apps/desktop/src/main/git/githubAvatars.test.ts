import { describe, expect, it, vi } from 'vitest';
import { readGithubAvatar, rememberGithubAvatar } from './githubAvatars';

/**
 * The window can not load pictures from the web (see appCsp), so main fetches the avatars. Only
 * pictures GitHub itself named, from GitHub's own picture host, may come through here.
 */

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

function picture(body: BodyInit = PNG, type = 'image/png', status = 200): Response {
  return new Response(body, { status, headers: { 'content-type': type } });
}

describe('readGithubAvatar', () => {
  it('fetches a small copy of the picture and returns it inline', async () => {
    rememberGithubAvatar('acme', 'https://avatars.githubusercontent.com/u/1?v=4');
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => picture());

    expect(await readGithubAvatar('acme', fetch)).toBe(
      `data:image/png;base64,${PNG.toString('base64')}`,
    );
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]?.[0]).toBe('https://avatars.githubusercontent.com/u/1?v=4&s=64');
  });

  it('finds the account whatever the case of its name', async () => {
    rememberGithubAvatar('SmartClouds', 'https://avatars.githubusercontent.com/u/2?v=4');

    expect(await readGithubAvatar('smartclouds', async () => picture())).toMatch(/^data:image/);
  });

  it('fetches nothing for an account GitHub never listed', async () => {
    const fetch = vi.fn(async () => picture());

    expect(await readGithubAvatar('stranger', fetch)).toBeNull();
    expect(await readGithubAvatar('__proto__', fetch)).toBeNull();
    expect(await readGithubAvatar(undefined, fetch)).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    'http://avatars.githubusercontent.com/u/1',
    'https://githubusercontent.com.evil.example/u/1',
    'https://evilgithubusercontent.com/u/1',
    'http://127.0.0.1:8080/u/1',
    'file:///etc/passwd',
    'not a url',
    '',
  ])('refuses a picture at %j', async (url) => {
    rememberGithubAvatar('odd', url);
    const fetch = vi.fn(async () => picture());

    expect(await readGithubAvatar('odd', fetch)).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('forgets the picture of an account that no longer has one', async () => {
    rememberGithubAvatar('gone', 'https://avatars.githubusercontent.com/u/3');
    rememberGithubAvatar('gone', null);

    expect(await readGithubAvatar('gone', async () => picture())).toBeNull();
  });

  it.each([
    ['an error page', () => picture('nope', 'text/html', 404)],
    ['something that is not a picture', () => picture('<html>', 'text/html')],
    ['an SVG, which can carry scripts', () => picture('<svg/>', 'image/svg+xml')],
    ['an empty answer', () => picture('')],
    ['a picture far too big for a list', () => picture(Buffer.alloc(600 * 1024))],
  ])('gives no picture for %s', async (_name, answer) => {
    rememberGithubAvatar('acme', 'https://avatars.githubusercontent.com/u/1');

    expect(await readGithubAvatar('acme', async () => answer())).toBeNull();
  });

  it('gives no picture when GitHub can not be reached', async () => {
    rememberGithubAvatar('acme', 'https://avatars.githubusercontent.com/u/1');

    expect(
      await readGithubAvatar('acme', async () => {
        throw new Error('net::ERR_INTERNET_DISCONNECTED');
      }),
    ).toBeNull();
  });
});
