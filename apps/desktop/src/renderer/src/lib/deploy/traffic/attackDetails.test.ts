import type { AttackRequestInfo } from '@shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import { describe, expect, it } from 'vitest';
import {
  answerBands,
  answeredProbes,
  attackLasted,
  attackPace,
  isActive,
  strikes,
} from './attackDetails';

/** The sums behind an attack's details (E126): answers by class, answered probes, time and pace. */

const MINUTE = 60_000;

function request(status: number, path = '/', at = 0): AttackRequestInfo {
  return { atUnixMs: at, method: 'GET', path, status };
}

describe('attack details', () => {
  it('groups status codes into what the server did, biggest first, unknown codes as Other', () => {
    expect(
      answerBands([
        { value: '404', count: 19 },
        { value: '200', count: 6 },
        { value: '301', count: 2 },
        { value: '403', count: 1 },
        { value: '502', count: 3 },
        { value: 'Other', count: 4 },
        { value: '0', count: 1 },
      ]),
    ).toEqual([
      { band: 'refused', label: 'Refused or not found', count: 20 },
      { band: 'answered', label: 'Answered', count: 6 },
      { band: 'other', label: 'Other', count: 5 },
      { band: 'failed', label: 'Server errors', count: 3 },
      { band: 'redirected', label: 'Redirected', count: 2 },
    ]);
    expect(answerBands([])).toEqual([]);
  });

  it('finds the probes the server answered, once each, but not for password guessing or floods', () => {
    const requests = [
      request(200, '/wp-config.php.bak'),
      request(404, '/.env'),
      request(204, '/wp-config.php.bak'),
      request(200, '/.git/config'),
    ];

    expect(answeredProbes('scan', requests)).toEqual({
      count: 3,
      paths: ['/wp-config.php.bak', '/.git/config'],
    });
    expect(answeredProbes('injection', requests).count).toBe(3);
    expect(answeredProbes('bruteForce', requests).count).toBe(0);
    expect(answeredProbes('flood', requests).count).toBe(0);
    // A web shell path that answered is the worst of them (T030).
    expect(answeredProbes('shell', requests)).toEqual({
      count: 3,
      paths: ['/wp-config.php.bak', '/.git/config'],
    });
    expect(answeredProbes('scan', [request(404)]).count).toBe(0);
  });

  it('says how long an attack lasted in words a person reads at a glance', () => {
    expect(attackLasted(0, 30_000)).toBe('Under a minute');
    expect(attackLasted(0, 7 * MINUTE)).toBe('7m');
    expect(attackLasted(0, 178 * MINUTE)).toBe('2h 58m');
    expect(attackLasted(0, 120 * MINUTE)).toBe('2h');
    expect(attackLasted(0, (2 * 24 * 60 + 90) * MINUTE)).toBe('2d 1h');
  });

  it('gives the pace per minute, or per hour when it was slow', () => {
    expect(attackPace(412, 0, 178 * MINUTE)).toBe('2.3 a minute');
    expect(attackPace(9120, 0, 60 * MINUTE)).toBe('152 a minute');
    expect(attackPace(17, 0, 60 * MINUTE)).toBe('17 an hour');
    expect(attackPace(20, 0, 10_000)).toBe('20 a minute');
  });

  it('counts an attack seen in the last ten minutes as going on', () => {
    expect(isActive(100 * MINUTE - 9 * MINUTE, 100 * MINUTE)).toBe(true);
    expect(isActive(100 * MINUTE - 11 * MINUTE, 100 * MINUTE)).toBe(false);
  });

  it('places each request along the strip, oldest left, coloured by its answer', () => {
    const ticks = strikes([
      request(404, '/a', 3000),
      request(200, '/b', 2000),
      request(500, '/c', 1000),
    ]);

    expect(ticks.from).toBe(1000);
    expect(ticks.to).toBe(3000);
    expect(ticks.marks.map((mark) => [mark.at, mark.band])).toEqual([
      [0, 'failed'],
      [0.5, 'answered'],
      [1, 'refused'],
    ]);
    expect(strikes([request(404, '/', 5)]).marks[0]?.at).toBe(0.5);
    expect(strikes([]).marks).toEqual([]);
  });
});
