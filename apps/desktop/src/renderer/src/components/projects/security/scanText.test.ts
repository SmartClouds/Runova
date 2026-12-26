import { SECURITY_SCANNERS } from '@runova/core';
import { describe, expect, it } from 'vitest';
import { estimateMinutes, lastProblem, parseLogLine, readableLine, waitingFor } from './scanText';

/** Scanner output is written for a terminal. These turn it into something a person can read. */

const TRIVY =
  '2026-12-26T08:23:36+03:30\tINFO\t[secret] Loading the config file for secret scanning...\tconfig_path="trivy-secret.yaml"';

describe('readableLine', () => {
  it('drops the timestamp, level, scope and fields of a log line', () => {
    expect(readableLine(TRIVY)).toBe('Loading the config file for secret scanning...');
  });

  it('reads the same line when its tabs became spaces', () => {
    expect(readableLine(TRIVY.replaceAll('\t', ' '))).toBe(
      'Loading the config file for secret scanning...',
    );
  });

  it('leaves a plain sentence alone', () => {
    expect(readableLine('Building CodeQL database')).toBe('Building CodeQL database');
    expect(readableLine('Checked 3 files, [ok] all fine')).toBe('Checked 3 files, [ok] all fine');
  });

  it('has nothing to say for a piece of a JSON report', () => {
    expect(readableLine('{"version":"2.1.0","runs":[')).toBe('');
    expect(readableLine('   ')).toBe('');
  });
});

describe('parseLogLine', () => {
  it('splits off the time and the level', () => {
    expect(parseLogLine('2026-12-26T08:23:36+03:30\tWARN\tFile is too large')).toEqual({
      time: '2026-12-26T08:23:36+03:30',
      level: 'warn',
      label: 'WARN',
      text: 'File is too large',
    });
  });

  it('keeps a line it does not recognize whole', () => {
    expect(parseLogLine('  INFOrmation about x')).toEqual({
      time: null,
      level: null,
      label: null,
      text: '  INFOrmation about x',
    });
  });
});

describe('lastProblem', () => {
  it('finds the last error the scanner printed, in full', () => {
    const log = [
      '2026-12-26T08:22:00+03:30\tERROR\tfirst problem',
      TRIVY,
      '2026-12-26T08:27:17+03:30\tFATAL\tFatal error\trun error: fs scan error: context deadline exceeded',
      '',
    ].join('\n');
    expect(lastProblem(log)).toBe('run error: fs scan error: context deadline exceeded');
  });

  it('says nothing when there is no error line', () => {
    expect(lastProblem(TRIVY)).toBeNull();
    expect(lastProblem(null)).toBeNull();
  });
});

describe('estimateMinutes', () => {
  it('reads the range of every scanner', () => {
    for (const scanner of SECURITY_SCANNERS) {
      const range = estimateMinutes(scanner.id);
      expect(range, scanner.id).not.toBeNull();
      expect(range?.max ?? 0).toBeGreaterThan(range?.min ?? 0);
    }
  });
});

describe('waitingFor', () => {
  it('names the scanners that run first', () => {
    expect(waitingFor('bearer', ['trivy', 'bearer'], () => false)).toBe('Starts after Trivy');
    expect(waitingFor('bearer', ['semgrep', 'trivy', 'bearer'], () => false)).toBe(
      'Starts after Semgrep and Trivy',
    );
    expect(waitingFor('strix', ['semgrep', 'trivy', 'bearer', 'strix'], () => false)).toBe(
      'Starts after 3 others',
    );
  });

  it('is getting ready once nothing is ahead of it', () => {
    expect(waitingFor('trivy', ['semgrep', 'trivy'], () => false)).toBe('Getting ready');
    expect(waitingFor('bearer', ['trivy', 'bearer'], (id) => id === 'trivy')).toBe('Getting ready');
  });
});
