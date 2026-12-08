import { describe, expect, it } from 'vitest';
import { methodText } from './sshSignInText';

/** The way sshd says how someone got in, in a word a person reads (T033). */

describe('methodText', () => {
  it('names the methods sshd logs, and passes on one it does not know', () => {
    expect(
      [
        'publickey',
        'password',
        'keyboard-interactive/pam',
        'hostbased',
        'gssapi-with-mic',
        'none',
        'other',
      ].map(methodText),
    ).toEqual([
      'Key',
      'Password',
      'Password (PAM)',
      'Host key',
      'Kerberos',
      'No password',
      'other',
    ]);
  });
});
