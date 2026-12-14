import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { TEST_MAIL_IMAGE } from '../mailImage.testing.js';
import { catalogImageReference, renderCatalogApp } from '../render.js';
import { generateCatalogSecrets } from '../secrets.js';
import { runovaMail } from './runovaMail.js';

const install = resolve(import.meta.dirname, '../../../../../../apps/mail/install');
const template = runovaMail(TEST_MAIL_IMAGE);
const secrets = generateCatalogSecrets(template.secrets);

function rendered() {
  const result = renderCatalogApp(template, { secrets });
  if (!result.ok) throw new Error(result.reason);
  return result.render;
}

describe('Runova Mail', () => {
  it('is the same two services as in the installer for servers without Runova', () => {
    const store = parse(rendered().compose);
    const script = parse(readFileSync(resolve(install, 'compose.yaml'), 'utf8'));

    // What differs on purpose: who updates it, the way to the setup page, and what .env decides.
    expect(script.services.mail.environment.Mail__InstalledBy).toBe('script');
    expect(script.services.mail.environment.Mail__TemporaryAddress).toBe('true');
    delete script.services.mail.environment.Mail__TemporaryAddress;
    script.services.mail.environment.Mail__InstalledBy = 'runova';
    expect(script.services.mail.ports).toEqual(['127.0.0.1:${MAIL_PORT:-880}:8480']);
    script.services.mail.ports = ['127.0.0.1:880:8480'];
    script.services.mail.image = store.services.mail.image;
    script.services.garage.image = store.services.garage.image;
    for (const service of Object.values<Record<string, Record<string, unknown>>>(script.services)) {
      // Only so that nobody waits half a minute in front of a terminal.
      delete service.healthcheck.start_interval;
    }

    expect(script.services).toEqual(store.services);
    expect(script.configs).toEqual(store.configs);
    expect(script.volumes).toEqual(store.volumes);
  });

  /**
   * Runova talks to this port over SSH, passwords and all. Anybody with a shell on the server can
   * listen on one above 1023 while the mail server is down, and would be taken for it (E168).
   */
  it('takes only a port that nobody but root can listen on', () => {
    for (const port of [1, 443, 1023])
      expect(template.parameters.parse({ port })).toEqual({ port });
    for (const port of [0, 1024, 8480, 70_000, 88.5])
      expect(template.parameters.safeParse({ port }).success, String(port)).toBe(false);
    expect(template.parameters.parse({})).toEqual({ port: 880 });
  });

  it('brings the same Garage', () => {
    const text = readFileSync(resolve(install, 'garage-image.txt'), 'utf8').trim();

    expect(text).toBe(catalogImageReference(template.versions[0].images.storage));
  });

  it('opens nothing but one port to the server itself, and shows the setup code masked', () => {
    const out = rendered();

    expect(out.ports).toEqual([
      expect.objectContaining({ hostIp: '127.0.0.1', published: 880, target: 8480 }),
    ]);
    expect(out.web).toBeNull();
    const code = out.facts.find((fact) => fact.id === 'setup-code');
    expect(code?.value).toBe(secrets.MAIL_SETUP_CODE);
    expect(code?.masked).not.toContain(secrets.MAIL_SETUP_CODE);
  });
});
