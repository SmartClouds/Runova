import type { Transport } from '@runova/mail-ui';

/** Saves what a request answered, the way a link with `download` does. */
function save(content: Blob, name: string): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(content);
  link.download = name;
  link.click();
  URL.revokeObjectURL(link.href);
}

async function read(answer: Response): Promise<unknown> {
  const text = await answer.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** The API on the address this page came from. The cookie goes along by itself. */
export const browserTransport: Transport = async ({ method, path, json, file, saveAs, signal }) => {
  const answer = await fetch(path, {
    method,
    signal,
    credentials: 'same-origin',
    headers: json === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: json === undefined ? file : JSON.stringify(json),
  });
  if (saveAs && answer.ok) {
    save(await answer.blob(), saveAs);
    return { status: answer.status, body: undefined };
  }
  return { status: answer.status, body: await read(answer) };
};
