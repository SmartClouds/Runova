import { ipcMain } from 'electron';
import type { TranslateTextInput } from '../../shared/apiTypes';
import { IPC } from '../../shared/ipcChannels';
import { store } from '../store';

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * The gtx endpoint carries the text in the query string, so a long request
 * comes back truncated or not at all. Anything past this goes out in pieces.
 */
const MAX_TRANSLATE_CHARS = 1200;

/**
 * The endpoint answers in well under a second. Without a limit a stalled connection
 * leaves the request (and the spinner waiting on it) hanging for minutes per attempt.
 */
const TRANSLATE_REQUEST_TIMEOUT_MS = 15_000;

/** In-flight translations that carried a requestId, so the renderer can stop them. */
const inFlightTranslations = new Map<string, AbortController>();

/**
 * Splits on paragraph breaks first, then on line breaks, and only cuts inside a
 * line when that single line is over the budget on its own. The separators stay
 * attached to the pieces they follow, so joining the results back together is a
 * plain concatenation and the original layout survives the trip.
 */
function splitForTranslation(text: string): string[] {
  const pieces: string[] = [];
  const push = (piece: string): void => {
    if (piece.length <= MAX_TRANSLATE_CHARS) {
      pieces.push(piece);
      return;
    }
    const lines = piece.split(/(?<=\n)/);
    if (lines.length > 1) {
      for (const line of lines) push(line);
      return;
    }
    for (let i = 0; i < piece.length; i += MAX_TRANSLATE_CHARS) {
      pieces.push(piece.slice(i, i + MAX_TRANSLATE_CHARS));
    }
  };
  for (const paragraph of text.split(/(?<=\n\n)/)) push(paragraph);

  // Pack them back up, so a short document still goes out as one request.
  const chunks: string[] = [];
  for (const piece of pieces) {
    const last = chunks.at(-1);
    if (last !== undefined && last.length + piece.length <= MAX_TRANSLATE_CHARS) {
      chunks[chunks.length - 1] = last + piece;
    } else {
      chunks.push(piece);
    }
  }
  return chunks;
}

const ARABIC_SCRIPT = /\p{Script=Arabic}/u;

/** Languages written in Arabic script that the endpoint can detect or translate into. */
const ARABIC_SCRIPT_LANGS = new Set(['ar', 'ckb', 'fa', 'ps', 'sd', 'ug', 'ur']);

/** Letters Arabic uses and Persian doesn't. Anything without them is taken as Persian. */
const ARABIC_ONLY_LETTERS = /[ةىأإ]/;
const PERSIAN_ONLY_LETTERS = /[پچژگ]/;

interface ChunkTranslation {
  text: string;
  /** The source language the endpoint settled on, when it says. */
  detectedLang: string | null;
}

// Uses Google Translate's free "gtx" web-client endpoint (no API key, no
// billing) rather than the paid Cloud Translation API. That's what lets
// Prompt Builder offer direct translation with zero setup. It's an
// undocumented, unofficial endpoint that Google could change or block without
// notice; callers should treat failures as recoverable.
async function requestTranslation(
  text: string,
  sourceLang: string,
  targetLang: string,
  signal: AbortSignal,
): Promise<ChunkTranslation> {
  const url = new URL('https://translate.googleapis.com/translate_a/single');
  url.searchParams.set('client', 'gtx');
  url.searchParams.set('sl', sourceLang);
  url.searchParams.set('tl', targetLang);
  url.searchParams.set('dt', 't');
  url.searchParams.set('q', text);

  let response: Response;
  try {
    response = await fetch(url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(TRANSLATE_REQUEST_TIMEOUT_MS)]),
    });
  } catch (error) {
    if ((error as Error | undefined)?.name === 'TimeoutError') {
      throw new Error('The translation service did not answer in time.', { cause: error });
    }
    throw error;
  }
  if (!response.ok) {
    throw new Error(`Translate request failed with status ${response.status}`);
  }

  const data: unknown = await response.json();
  // Response shape: [[[translatedChunk, originalChunk, ...], ...], _, detectedLang, ...]
  const segments = Array.isArray(data) ? data[0] : null;
  if (!Array.isArray(segments)) {
    throw new Error('Unexpected translate response shape.');
  }

  const detectedLang = (data as unknown[])[2];
  return {
    text: segments
      .map((segment) => (Array.isArray(segment) ? String(segment[0] ?? '') : ''))
      .join(''),
    detectedLang: typeof detectedLang === 'string' ? detectedLang : null,
  };
}

/**
 * The endpoint detects one language for the whole request. When a few lines of English come
 * before a Persian sentence it settles on English and hands the Persian back untouched, so
 * text that still has Arabic script in it is asked for again with the source named. English
 * inside that second request passes through as it is.
 */
async function translateChunk(
  text: string,
  targetLang: string,
  signal: AbortSignal,
): Promise<string> {
  const first = await requestTranslation(text, 'auto', targetLang, signal);
  const missedArabicScript =
    !ARABIC_SCRIPT_LANGS.has(targetLang) &&
    !ARABIC_SCRIPT_LANGS.has(first.detectedLang ?? '') &&
    ARABIC_SCRIPT.test(first.text);
  if (!missedArabicScript) return first.text;

  const isArabic = ARABIC_ONLY_LETTERS.test(text) && !PERSIAN_ONLY_LETTERS.test(text);
  const second = await requestTranslation(text, isArabic ? 'ar' : 'fa', targetLang, signal);
  return second.text;
}

async function translateText(
  text: string,
  targetLang: string,
  signal: AbortSignal,
): Promise<string> {
  if (!text.trim()) return '';

  const out: string[] = [];
  for (const chunk of splitForTranslation(text)) {
    // Sequential on purpose: the endpoint is undocumented and unauthenticated,
    // and firing a dozen requests at once is the quickest way to be blocked.
    // Whitespace-only pieces have nothing to translate and come back empty.
    out.push(chunk.trim() ? await translateChunk(chunk, targetLang, signal) : chunk);
  }
  return out.join('');
}

async function translateTextWithRetries(
  text: string,
  targetLang: string,
  signal: AbortSignal,
): Promise<string> {
  const { translateMaxRetries } = await store.getSettings();
  const maxAttempts = 1 + Math.max(0, translateMaxRetries);

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    signal.throwIfAborted();
    try {
      return await translateText(text, targetLang, signal);
    } catch (error) {
      // A cancelled request is over, retrying it would only restart what the user stopped.
      if (signal.aborted) throw error;
      lastError = error;
      if (attempt < maxAttempts) await delay(500 * attempt);
    }
  }
  throw lastError;
}

export function registerTranslateHandlers(): void {
  ipcMain.handle(IPC.translate.text, async (_event, input: TranslateTextInput): Promise<string> => {
    const controller = new AbortController();
    if (input.requestId) inFlightTranslations.set(input.requestId, controller);
    try {
      return await translateTextWithRetries(input.text, input.targetLang, controller.signal);
    } finally {
      if (input.requestId) inFlightTranslations.delete(input.requestId);
    }
  });

  ipcMain.handle(IPC.translate.cancel, (_event, requestId: string): boolean => {
    const controller = inFlightTranslations.get(requestId);
    if (!controller) return false;
    controller.abort();
    inFlightTranslations.delete(requestId);
    return true;
  });
}
