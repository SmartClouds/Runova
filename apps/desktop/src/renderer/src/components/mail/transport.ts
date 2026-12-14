import type { Transport } from '@runova/mail-ui';
import { MAIL_METHODS } from '@shared/mail/bridge';

/** Carries what the panel asks to the main process, which signs it and sends it to the server. */
export const bridgeTransport =
  (server: string): Transport =>
  async ({ method, path, json, file, saveAs, signal }) => {
    if (file) throw new Error('A file cannot be sent from here.');
    if (!MAIL_METHODS.includes(method)) throw new Error('The mail server does not do that.');
    signal?.throwIfAborted();
    const answer = await window.runova.mail.request({
      server,
      method,
      path,
      ...(json !== undefined && { json }),
      ...(saveAs !== undefined && { saveAs }),
    });
    // The request itself cannot be taken back, but nobody waits for its answer any more.
    signal?.throwIfAborted();
    return answer;
  };
