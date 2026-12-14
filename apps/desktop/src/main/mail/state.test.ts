import { describe, expect, it } from 'vitest';
import { MailState, mailAddress, type StoredMailServer } from './state';

const one: StoredMailServer = {
  id: '11111111-1111-4111-8111-111111111111',
  url: 'https://mail.example.com',
  serverId: 'web-1',
  port: 8480,
  label: 'Web 1',
  email: 'sam@example.com',
  refresh: { mode: 'safeStorage', ciphertext: 'sealed' },
  cloudflare: { accountId: 'home', tokenId: 'token-1' },
};

function memory(start: unknown = null) {
  let file = start;
  return {
    port: {
      read: async () => structuredClone(file),
      write: async (value: unknown) => {
        // As slow as a disk, so that two writes can meet.
        await new Promise((done) => setTimeout(done, 1));
        file = structuredClone(value);
      },
    },
    file: () => file,
  };
}

describe('the mail servers on this computer', () => {
  it('keeps, changes and forgets them, one change after the other', async () => {
    const state = new MailState(memory().port);
    const two = { ...one, id: '22222222-2222-4222-8222-222222222222', url: null };

    await Promise.all([
      state.save(one),
      state.save(two),
      state.patch(one.id, { email: 'kim@example.com' }),
      state.patch('33333333-3333-4333-8333-333333333333', { email: 'nobody' }),
    ]);

    expect(await state.list()).toEqual([{ ...one, email: 'kim@example.com' }, two]);
    await state.remove(one.id);
    expect(await state.list()).toEqual([two]);
    await expect(state.find(one.id)).rejects.toThrow('not connected here any more');
  });

  it('drops what it cannot read', async () => {
    const bad = [
      { ...one, url: 'http://mail.example.com' },
      { ...one, url: 'https://mail.example.com/elsewhere' },
      { ...one, url: null, serverId: null },
      { ...one, port: 0 },
      { ...one, refresh: 'plain-token' },
      { ...one, id: '../x' },
      { ...one, cloudflare: 'token' },
      'text',
    ];
    expect(await new MailState(memory({ version: 1, servers: [...bad, one] }).port).list()).toEqual(
      [one],
    );
    for (const file of [null, 'x', [], { version: 2, servers: [one] }, { version: 1, servers: 5 }])
      expect(await new MailState(memory(file).port).list()).toEqual([]);
  });

  it('moves the sealed sign-ins when the passkey changes, all of them or none', async () => {
    const store = memory();
    const state = new MailState(store.port);
    const out = { ...one, id: '22222222-2222-4222-8222-222222222222', refresh: null };
    await state.save(one);
    await state.save(out);

    const before = store.file();
    const commit = await state.sealed.prepare(async () => ({
      mode: 'passphrase',
      ciphertext: 'moved',
      iv: 'i',
      authTag: 't',
    }));
    expect(store.file()).toEqual(before);
    await commit();

    const [first, second] = await state.list();
    expect(first?.refresh).toMatchObject({ mode: 'passphrase', ciphertext: 'moved' });
    expect(second?.refresh).toBeNull();
  });

  it.each([
    ['mail.example.com', 'https://mail.example.com'],
    ['  HTTPS://Mail.Example.com/admin/domains?x=1 ', 'https://mail.example.com'],
    ['mail.example.com:8443', 'https://mail.example.com:8443'],
    ['http://mail.example.com', null],
    ['https://user:pass@mail.example.com', null],
    ['javascript:alert(1)', null],
    ['file:///etc/passwd', null],
    ['', null],
    [42, null],
  ])('reads %s as an address', (given, expected) => {
    expect(mailAddress(given)).toBe(expected);
  });
});
