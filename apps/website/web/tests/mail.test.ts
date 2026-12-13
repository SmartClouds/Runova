import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BUILD_VERSION } from '../src/lib/download/release';
import { mailLatest } from '../src/lib/mail';
import { GET as installer } from '../src/pages/mail/install.sh';
import { GET as latest } from '../src/pages/mail/latest.json';

type Context = Parameters<typeof installer>[0];

describe('/mail/install.sh', () => {
  it('is the whole installer of this release, as text', async () => {
    const response = await installer({} as Context);
    const script = await response.text();

    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(script.startsWith('#!/bin/sh\n')).toBe(true);
    expect(script).toContain(`VERSION='${BUILD_VERSION}'`);
    expect(script.trimEnd().split('\n').at(-1)).toBe('# end of the Runova Mail installer');
    const command = readFileSync(
      new URL('../../../mail/install/runova-mail.sh', import.meta.url),
      'utf8',
    );
    expect(script).toContain(command.replaceAll('\r\n', '\n').trimEnd());
  });
});

describe('/mail/latest.json', () => {
  it('names this release', async () => {
    expect(await (await latest({} as Context)).json()).toEqual({ version: BUILD_VERSION });
  });

  it('never tells servers to move to a version that is not finished', () => {
    expect(mailLatest('5.0.0-beta.1')).toBeNull();
  });
});

describe('the image of the site', () => {
  it('gets the parts of the installer', () => {
    const read = (name: string) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

    expect(read('Dockerfile.dockerignore').split(/\r?\n/)).toContain('!apps/mail/install');
    expect(read('Dockerfile')).toContain('COPY apps/mail/install /repo/apps/mail/install');
  });
});
