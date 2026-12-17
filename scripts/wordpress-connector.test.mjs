// The WordPress connector's Docker containers must not add network interfaces on the host. Every
// container on a bridge adds a veth whose IPv6 address comes and goes, and a browser in another CI
// job on the same machine took each one for a network change: the website end-to-end tests failed
// with ERR_NETWORK_CHANGED and a cancelled download while the smoke tests ran (CI #536).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { cliRunArgs } from '../apps/wordpress-connector/tests/smoke/fixture.mjs';
import { dockerRunArgs } from './wordpress-connector.mjs';

/** The value after each --network flag. */
function networks(args) {
  return args.flatMap((arg, i) => (arg === '--network' ? [args[i + 1]] : []));
}

test('PHPUnit, php -l and the sniffs run with no network', () => {
  for (const image of ['php:8.3-cli', 'php:7.4-cli']) {
    assert.deepEqual(networks(dockerRunArgs(image, 'lint-83', ['php', '-l', 'x.php'])), ['none']);
  }
});

test('the flags come before the image, so docker reads them and the command does not', () => {
  const args = dockerRunArgs('php:8.3-cli', 'lint-83', ['php', '-l', 'x.php']);
  assert.ok(args.indexOf('--network') < args.indexOf('php:8.3-cli'));
  assert.deepEqual(args.slice(-3), ['php', '-l', 'x.php']);
});

test('only Composer, which downloads packages, keeps the default network', () => {
  assert.deepEqual(networks(dockerRunArgs('composer:2', 'composer', ['install'])), []);
});

test("WP-CLI joins the WordPress container's network instead of the bridge", () => {
  const args = cliRunArgs({
    name: 'runova-wpc-18990',
    cliImage: 'wordpress:cli-php8.3',
    suffix: 'ab12',
    args: ['plugin', 'list'],
  });
  assert.deepEqual(networks(args), ['container:runova-wpc-18990-wp']);
  assert.ok(args.indexOf('--network') < args.indexOf('wordpress:cli-php8.3'));
  assert.deepEqual(args.slice(-3), ['wp', 'plugin', 'list']);
  // It still finds the database the way WordPress does.
  assert.ok(args.includes('WORDPRESS_DB_HOST=db'));
});

test('only the database and WordPress containers are on the bridge network', () => {
  const fixture = readFileSync(
    new URL('../apps/wordpress-connector/tests/smoke/fixture.mjs', import.meta.url),
    'utf8',
  );
  const onBridge = fixture.match(/'--network',\s*network,/g) ?? [];
  assert.equal(onBridge.length, 2);
  assert.doesNotMatch(fixture, /'run',\s*'--rm',[\s\S]{0,80}'--network',\s*network/);
});
