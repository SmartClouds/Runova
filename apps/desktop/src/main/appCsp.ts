/**
 * The Content-Security-Policy of the app's own pages, set on every response of the default
 * session. Vite's dev server needs an inline HMR/preamble script and a websocket back to itself;
 * the packaged app never talks to either, so production stays locked down to 'self'.
 *
 * - Blueprint attachments are served from the app's own scheme, so it is named in img-src and
 *   media-src; media-src would otherwise fall back to default-src and refuse an attached video.
 * - The pictures on boards come from `board-file:` (E143), which main fills with the account.
 * - Remote Desktop runs Devolutions' IronRDP as WebAssembly: compiling it needs
 *   'wasm-unsafe-eval', the module ships inline so it is fetched from a data: URL, and the session
 *   reaches its server through the loopback-only proxy in main/rdp/proxy.ts.
 * - Studio previews scenes in iframes from `studio-scene:` (E33). Those pages carry their own,
 *   much stricter policy, which `keepsOwnCsp` leaves in place.
 * - Studio's editor shows imported media and its preview files from `studio-media:` (E35):
 *   pictures, video and sound, and the waveform peaks it fetches.
 * - Studio's voice panel plays sound it holds in memory from `blob:` URLs in media-src: a take
 *   just recorded, and a voice sample before a narration run. Only the page itself can make one.
 */

export interface AppCspOptions {
  isDev: boolean;
  blueprintScheme: string;
  boardScheme: string;
  studioSceneScheme: string;
  studioMediaScheme: string;
}

export function appCsp({
  isDev,
  blueprintScheme,
  boardScheme,
  studioSceneScheme,
  studioMediaScheme,
}: AppCspOptions): string {
  const scenes = `${studioSceneScheme}:`;
  const media = `${studioMediaScheme}:`;
  const files = `${blueprintScheme}: ${media}`;
  const pictures = `${files} ${boardScheme}:`;
  const rdp = { script: "'wasm-unsafe-eval'", connect: 'data: ws://127.0.0.1:*' };
  return isDev
    ? `default-src 'self' http://localhost:5173 ws://localhost:5173; script-src 'self' 'unsafe-inline' ${rdp.script} http://localhost:5173; style-src 'self' 'unsafe-inline'; img-src 'self' data: ${pictures}; media-src 'self' blob: ${files}; font-src 'self' data:; connect-src 'self' ${rdp.connect} ${media} http://localhost:5173 ws://localhost:5173; worker-src 'self' blob:; frame-src 'self' http://localhost:5173 ${scenes};`
    : `default-src 'self'; script-src 'self' ${rdp.script}; style-src 'self' 'unsafe-inline'; img-src 'self' data: ${pictures}; media-src 'self' blob: ${files}; font-src 'self' data:; connect-src 'self' ${rdp.connect} ${media}; worker-src 'self' blob:; frame-src 'self' ${scenes};`;
}

/**
 * A Studio scene page keeps the policy it was served with. The app's policy would loosen it: it
 * allows the loopback websocket and the dev server, and scene code must reach no network at all.
 */
export function keepsOwnCsp(url: string, studioSceneScheme: string): boolean {
  return url.startsWith(`${studioSceneScheme}:`);
}
