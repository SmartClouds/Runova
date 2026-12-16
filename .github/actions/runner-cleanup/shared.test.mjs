// Run with: node --test .github/actions/runner-cleanup/shared.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  busiestProcessesIn,
  etimeSeconds,
  leftoverContainersIn,
  replacedWebsiteImages,
  strayProcessesIn,
} from './shared.mjs';

const work = '/Volumes/SmartAgent-Mac-01/actions-runner/_work';

test('reads every shape of ps etime', () => {
  assert.equal(etimeSeconds('00:07'), 7);
  assert.equal(etimeSeconds('12:34'), 754);
  assert.equal(etimeSeconds('03:00:00'), 10_800);
  assert.equal(etimeSeconds('01-12:37:01'), 131_821);
  assert.equal(etimeSeconds('nonsense'), null);
});

test('picks only an old orphan of this user from this runner', () => {
  const ps = [
    // The pnpm that ran for a day and a half: picked.
    `69554     1   501 01-12:37:01 ${work}/_tool/setup-pnpm/node_modules/pnpm/pnpm self-update 12.18.0`,
    // A job's own process, still under its Runner.Worker.
    `70001 69990   501 01-12:37:01 ${work}/_tool/node/26/bin/node test.js`,
    // A fresh orphan, which a job running right now may still be waiting on.
    `70002     1   501    02:10:00 ${work}/_tool/dotnet/dotnet build-server`,
    // Another user's.
    `70003     1     0 03-00:00:00 ${work}/_tool/setup-pnpm/node_modules/pnpm/pnpm`,
    // The other runner on the same machine.
    '70004     1   501 03-00:00:00 /Users/me/actions-runner/curalink-ios/_work/_tool/node/bin/node',
    // Not from a work folder at all.
    '70005     1   501 03-00:00:00 /Applications/Chrome.app/Contents/MacOS/Chrome',
    // A folder whose name only starts like the work folder.
    `70006     1   501 03-00:00:00 ${work}2/_tool/node/bin/node`,
  ].join('\n');

  const strays = strayProcessesIn(ps, { uid: 501, workRoot: work });

  assert.deepEqual(
    strays.map((stray) => stray.pid),
    [69554],
  );
  assert.equal(strays[0].age, 131_821);
});

test('busiestProcessesIn lists the busiest first and skips what it can not read', () => {
  const ps = [
    '  101   0.0       00:05 /bin/sleep 100',
    '  202 786.7 01-14:05:45 /work/_tool/setup-pnpm/node_modules/pnpm/pnpm self-update 12.18.0',
    'garbage',
    '  303  12.5    10:00 cargo clippy',
  ].join('\n');
  const lines = busiestProcessesIn(ps, 2);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^\s+787%\s+202\s+01-14:05:45\s+.*self-update/);
  assert.match(lines[1], /^\s+13%\s+303\s+10:00\s+cargo clippy$/);
});

test('replacedWebsiteImages picks every website image but the newest of each', () => {
  const images = [
    'runova-website-api:4.9.0',
    'runova-website-web:4.9.0',
    'runova-website-api:4.8.0',
    'runova-website-api:<none>',
    'runova-website-web:4.7.1',
    'runova-test-server:ubuntu-24.04',
    'runova-test-server:rocky-9',
    'ghcr.io/smartclouds/runova-website-api:4.7.0',
    'postgres:18',
    'postgres:17',
    '',
  ];
  assert.deepEqual(replacedWebsiteImages(images), [
    'runova-website-api:4.8.0',
    'runova-website-web:4.7.1',
  ]);
});

test('leftoverContainersIn picks test containers and network orphans, only old ones when busy', () => {
  const now = Date.parse('2026-12-16T12:00:00Z');
  const server = 'a'.repeat(64);
  const line = (id, name, image, mode, created) =>
    [id.repeat(64), `/${name}`, image, mode, created].join('\t');
  const lines = [
    // A test server that is still running: young.
    `${server}\t/runova-test-debian-13-1-2\trunova-test-server:debian-13\tbridge\t2026-12-16T11:00:00.123456789Z`,
    // Its registry, by name: a test's, and its network's owner is there.
    line(
      'b',
      'runova-test-debian-13-1-2-registry',
      'registry:3',
      `container:${server}`,
      '2026-12-16T11:00:01Z',
    ),
    // A registry whose server is gone, from a run two days ago.
    line('c', 'elated_turing', 'registry:3', `container:${'f'.repeat(64)}`, '2026-12-14T03:00:00Z'),
    // A test server a cancelled job left a day ago, found by its image.
    line('d', 'nice_name', 'runova-test-server:rocky-9', 'bridge', '2026-12-15T10:00:00Z'),
    // Joined by name, owner still there: stays.
    line(
      'e',
      'sidecar',
      'busybox:1.37',
      'container:runova-test-debian-13-1-2',
      '2026-12-01T00:00:00Z',
    ),
    // Someone else's, old: stays.
    line('9', 'curalink-postgres-1', 'postgres:17', 'curalink_default', '2026-11-01T00:00:00Z'),
    // A creation time that does not parse.
    line('8', 'runova-e2e-ftp-1', 'ftp', 'bridge', 'yesterday'),
    '',
  ];

  assert.deepEqual(leftoverContainersIn(lines, { now }), {
    tests: [server, 'b'.repeat(64), 'd'.repeat(64), '8'.repeat(64)],
    orphans: ['c'.repeat(64)],
  });
  assert.deepEqual(leftoverContainersIn(lines, { now, minAgeMs: 12 * 60 * 60 * 1000 }), {
    tests: ['d'.repeat(64)],
    orphans: ['c'.repeat(64)],
  });
  assert.deepEqual(leftoverContainersIn([]), { tests: [], orphans: [] });
});
