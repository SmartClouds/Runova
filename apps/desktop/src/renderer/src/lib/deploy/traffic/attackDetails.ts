import type {
  AttackKind,
  AttackRequestInfo,
  AttackTally,
} from '@shared/deploy/protocol/generated/Runova.ServerCore.Contracts';

/**
 * The sums behind an attack's details (E126). Status codes become what the server did with the
 * request, in words; a probe the server answered with a 2xx is the one thing worth a warning,
 * since it may have handed something over (a login page always answers, and a flood is about
 * volume, so those two are left alone).
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** An attack with a request this recent counts as going on, as the core's alerts do. */
const ACTIVE_FOR = 10 * MINUTE;

export type AnswerBand = 'answered' | 'redirected' | 'refused' | 'failed' | 'other';

const BAND_LABEL: Record<AnswerBand, string> = {
  answered: 'Answered',
  redirected: 'Redirected',
  refused: 'Refused or not found',
  failed: 'Server errors',
  other: 'Other',
};

export function bandOf(status: number): AnswerBand {
  if (status >= 200 && status < 300) return 'answered';
  if (status >= 300 && status < 400) return 'redirected';
  if (status >= 400 && status < 500) return 'refused';
  if (status >= 500 && status < 600) return 'failed';
  return 'other';
}

export interface AnswerCount {
  band: AnswerBand;
  label: string;
  count: number;
}

/** Status codes added up by what the server did, most first. */
export function answerBands(statuses: readonly AttackTally[]): AnswerCount[] {
  const counts = new Map<AnswerBand, number>();
  for (const { value, count } of statuses) {
    const code = /^\d{3}$/.test(value) ? Number(value) : 0;
    const band = bandOf(code);
    counts.set(band, (counts.get(band) ?? 0) + count);
  }
  return [...counts]
    .map(([band, count]) => ({ band, label: BAND_LABEL[band], count }))
    .sort((a, b) => b.count - a.count);
}

/** Probes, injections and web shells the server answered with a 2xx, and the paths that did it, once each. */
export function answeredProbes(
  kind: AttackKind,
  requests: readonly AttackRequestInfo[],
): { count: number; paths: string[] } {
  if (kind !== 'scan' && kind !== 'injection' && kind !== 'shell') return { count: 0, paths: [] };
  const answered = requests.filter((request) => bandOf(request.status) === 'answered');
  return { count: answered.length, paths: [...new Set(answered.map((request) => request.path))] };
}

/** "Under a minute", "7m", "2h 58m", "2d 1h". */
export function attackLasted(firstUnixMs: number, lastUnixMs: number): string {
  const span = Math.max(0, lastUnixMs - firstUnixMs);
  if (span < MINUTE) return 'Under a minute';
  if (span < HOUR) return `${Math.floor(span / MINUTE)}m`;
  if (span < DAY) {
    const minutes = Math.floor((span % HOUR) / MINUTE);
    return `${Math.floor(span / HOUR)}h${minutes ? ` ${minutes}m` : ''}`;
  }
  const hours = Math.floor((span % DAY) / HOUR);
  return `${Math.floor(span / DAY)}d${hours ? ` ${hours}h` : ''}`;
}

function rate(value: number): string {
  return value < 10 ? String(Math.round(value * 10) / 10) : String(Math.round(value));
}

/** Requests a minute over the attack, or an hour when that is under one a minute. */
export function attackPace(count: number, firstUnixMs: number, lastUnixMs: number): string {
  const minutes = Math.max(1, (lastUnixMs - firstUnixMs) / MINUTE);
  const perMinute = count / minutes;
  return perMinute >= 1 ? `${rate(perMinute)} a minute` : `${rate(perMinute * 60)} an hour`;
}

export function isActive(lastSeenUnixMs: number, now = Date.now()): boolean {
  return now - lastSeenUnixMs < ACTIVE_FOR;
}

export interface Strikes {
  from: number;
  to: number;
  /** Where each request falls between from (0) and to (1), oldest first. */
  marks: { at: number; band: AnswerBand; request: AttackRequestInfo }[];
}

/** The requests along a strip from the oldest to the newest; a lone request sits in the middle. */
export function strikes(requests: readonly AttackRequestInfo[]): Strikes {
  if (requests.length === 0) return { from: 0, to: 0, marks: [] };
  const times = requests.map((request) => request.atUnixMs);
  const from = Math.min(...times);
  const to = Math.max(...times);
  const span = to - from;
  return {
    from,
    to,
    marks: [...requests]
      .sort((a, b) => a.atUnixMs - b.atUnixMs)
      .map((request) => ({
        at: span === 0 ? 0.5 : (request.atUnixMs - from) / span,
        band: bandOf(request.status),
        request,
      })),
  };
}
