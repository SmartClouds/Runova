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

/** What reading these options ends with: the port, or why it refuses. */
function portOf(...options) {
  const reader = /^read_options\(\) \{\n[\s\S]*?^\}$/m.exec(script)?.[0];
  const run = `set -eu
fail() { echo "no: $1"; exit 1; }
PORT=''
${reader}
read_options ${options.join(' ')}
echo "port \${PORT:-usual}"`;
  return spawnSync('sh', [], { input: run, encoding: 'utf8' }).stdout.trim();
}

test('it takes only a port that nobody but root can listen on', () => {
  assert.equal(portOf(), 'port usual');
  assert.equal(portOf('--port', '881'), 'port 881');
  for (const port of ['0', '1024', '8480', '99999', 'x', '-5'])
    assert.match(portOf('--port', port), /^no: --port/, port);
  assert.match(script, /^MAIL_PORT="\$\{port:-880\}"$/m);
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

/** What the installer does about the account, with these options and a command that ends like this. */
function connect(options, code = 0) {
  const part = (name) => new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?^\\}$`, 'm').exec(script)?.[0];
  const run = `set -eu
PORT= KEY= YES= ONLY_UPDATE=
say() { echo "$*"; }
step() { echo "> $*"; }
fail() { echo "failed: $*"; exit 1; }
stub() { echo "ran:$(printf ' [%s]' "$@")"; return ${code}; }
COMMAND=stub
${part('read_options')}
${part('connect')}
read_options "$@"
connect
echo done`;
  return spawnSync('sh', ['-s', '--', ...options], { input: run, encoding: 'utf8' }).stdout;
}

test('a key connects the server to an account, and a bad one stops nothing', () => {
  assert.equal(connect(['--yes']), 'done\n');
  assert.match(connect(['--key', 'rmk1.a b']), /ran: \[connect\] \[rmk1\.a b\]\ndone\n$/);
  assert.match(
    connect(['--key', 'old'], 1),
    /\[old\]\nSo the mail app shows no notifications yet\.[\s\S]*done\n$/,
  );
  assert.match(connect(['--key']), /^failed: --key needs a key/);
});
