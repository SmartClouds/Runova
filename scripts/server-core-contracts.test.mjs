import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { generatorEnv } from './server-core-contracts.mjs';

test('runs the generator on the newest runtime, not an old one that sees no SDK', () => {
  assert.equal(generatorEnv({}).DOTNET_ROLL_FORWARD, 'LatestMajor');
});

test('overrides a roll-forward setting the machine already has', () => {
  assert.equal(generatorEnv({ DOTNET_ROLL_FORWARD: 'Minor' }).DOTNET_ROLL_FORWARD, 'LatestMajor');
});

test('keeps the rest of the environment', () => {
  const env = generatorEnv({ PATH: '/bin', DOTNET_ROOT: '/opt/dotnet' });
  assert.equal(env.PATH, '/bin');
  assert.equal(env.DOTNET_ROOT, '/opt/dotnet');
});

test('the contracts command starts the generator with that environment', () => {
  const script = readFileSync(new URL('./server-core.mjs', import.meta.url), 'utf8');
  assert.match(script, /import \{ generatorEnv \} from '\.\/server-core-contracts\.mjs'/);
  assert.match(script, /\[\s*'tsrts',[\s\S]*?\],\s*generatorEnv\(\),?\s*\)/);
});
