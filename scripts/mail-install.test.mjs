import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { installerFor } from './mail-install.mjs';

const script = installerFor('4.10.0');

test('the installer is whole and has nothing left to fill in', () => {
  assert.ok(script.startsWith('#!/bin/sh\n'));
  assert.ok(script.endsWith('\nmain "$@"\n# end of the Runova Mail installer\n'));
  assert.ok(script.includes("VERSION='4.10.0'"));
  assert.doesNotMatch(script, /@[A-Z_]+@|\r/);
});

test('it carries the Compose file and the command as they are', () => {
  for (const name of ['compose.yaml', 'runova-mail.sh']) {
    const part = readFileSync(new URL(`../apps/mail/install/${name}`, import.meta.url), 'utf8');
    assert.ok(script.includes(part.replaceAll('\r\n', '\n').trimEnd()), name);
  }
});

test('the command knows the line the installer ends with', () => {
  const command = readFileSync(
    new URL('../apps/mail/install/runova-mail.sh', import.meta.url),
    'utf8',
  );
  assert.ok(command.includes(`'${script.trimEnd().split('\n').at(-1)}'`));
});

test('a shell can read it', () => {
  const read = spawnSync('sh', ['-n'], { input: script, encoding: 'utf8' });
  assert.equal(read.stderr, '');
  assert.equal(read.status, 0);
});

test('only a version goes into it', () => {
  for (const version of ['', 'latest', '4.9', "4.9.0'; rm -rf /; '", '4.9.0\n']) {
    assert.throws(() => installerFor(version), /not a version/);
  }
});

/** What `again` does with a command that fails this many times first. */
function again(failures) {
  const helper = /^again\(\) \{\n[\s\S]*?^\}$/m.exec(script)?.[0];
  const run = `set -eu
sleep() { echo "slept $1"; }
tries=0
flaky() { tries=$((tries + 1)); [ "$tries" -gt ${failures} ]; }
${helper}
again flaky || echo "gave up"
echo "tried $tries"`;
  return spawnSync('sh', [], { input: run, encoding: 'utf8' }).stdout;
}

test('what comes from the network is tried three times', () => {
  assert.equal(again(0), 'tried 1\n');
  assert.match(again(2), /slept 5\n[\s\S]*slept 20\ntried 3\n$/);
  assert.match(again(9), /slept 20\ngave up\ntried 3\n$/);
});
