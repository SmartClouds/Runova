/** Words for SSH sign-ins (T033) the desktop and the phone share. */

/** How the sign-in got in, in a word a person reads. */
export function methodText(method: string): string {
  switch (method) {
    case 'publickey':
      return 'Key';
    case 'password':
      return 'Password';
    case 'keyboard-interactive':
    case 'keyboard-interactive/pam':
      return 'Password (PAM)';
    case 'hostbased':
      return 'Host key';
    case 'gssapi-with-mic':
    case 'gssapi-keyex':
      return 'Kerberos';
    case 'none':
      return 'No password';
    default:
      return method;
  }
}
