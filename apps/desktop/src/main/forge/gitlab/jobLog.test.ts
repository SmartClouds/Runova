import { describe, expect, it } from 'vitest';
import { logTail, parseJobTrace } from './jobLog';

/** A GitLab job's log: one stream with section markers, carriage returns and colours in it. */

const ESC = String.fromCharCode(27);
const start = (name: string, title: string, options = '') =>
  `section_start:1700000000:${name}${options}\r${ESC}[0K${ESC}[36;1m${title}${ESC}[0;m`;
const end = (name: string) => `section_end:1700000005:${name}\r${ESC}[0K`;

const TRACE = [
  `${ESC}[0KRunning with gitlab-runner 18.1.0 (abc)${ESC}[0;m`,
  start('prepare_executor', 'Preparing the "docker" executor'),
  'Using Docker executor with image node:24 ...',
  end('prepare_executor') +
    start('step_script', 'Executing "step_script" stage', '[collapsed=true]'),
  `${ESC}[32;1m$ npm test${ESC}[0;m`,
  'progress 10%\rprogress 50%\rprogress 100%',
  'WARNING: something is off',
  'ok 1',
  end('step_script') + `${ESC}[31;1mERROR: Job failed: exit code 1`,
  `${ESC}[0;m`,
].join('\n');

describe('parseJobTrace', () => {
  it('turns sections into groups and drops every marker and colour', () => {
    const log = parseJobTrace(TRACE, 1);
    expect(log.lines).toEqual([
      { text: 'Running with gitlab-runner 18.1.0 (abc)', kind: 'plain' },
      { text: 'Preparing the "docker" executor', kind: 'group' },
      { text: 'Using Docker executor with image node:24 ...', kind: 'plain' },
      { text: 'Executing "step_script" stage', kind: 'group' },
      { text: '$ npm test', kind: 'command' },
      { text: 'progress 100%', kind: 'plain' },
      { text: 'WARNING: something is off', kind: 'warning' },
      { text: 'ok 1', kind: 'plain' },
      { text: 'ERROR: Job failed: exit code 1', kind: 'error' },
    ]);
    expect(log).toMatchObject({ number: 1, errors: 1, warnings: 1 });
  });

  it('reads the timestamps newer runners put on every line', () => {
    const stamped = [
      '2026-12-01T10:00:00.123456Z 00O Running with gitlab-runner 18.1.0',
      '2026-12-01T10:00:01.123456Z 01E ERROR: nope',
      '2026-12-01T10:00:02.123456Z 00O part one, ',
      '2026-12-01T10:00:02.223456Z 00O+part two',
    ].join('\n');
    expect(parseJobTrace(stamped, 1).lines).toEqual([
      { text: 'Running with gitlab-runner 18.1.0', kind: 'plain' },
      { text: 'ERROR: nope', kind: 'error' },
      { text: 'part one, part two', kind: 'plain' },
    ]);
  });

  it('has no lines for an empty trace', () => {
    expect(parseJobTrace('', 1)).toEqual({ number: 1, lines: [], errors: 0, warnings: 0 });
  });
});

describe('logTail', () => {
  it('keeps the end, where the failure is', () => {
    const text = logTail(`${'x\n'.repeat(5000)}ERROR: Job failed`, 200);
    expect(text.length).toBeLessThanOrEqual(220);
    expect(text).toMatch(/^\.\.\.\n/);
    expect(text).toMatch(/ERROR: Job failed$/);
  });
});
