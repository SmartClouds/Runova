import { describe, expect, it } from 'vitest';
import { COMMON_PASSWORDS } from './commonPasswords.js';
import { estimateStrength } from './strength.js';

/**
 * Writes `packages/protocol/test-vectors/strength-v1.json`: what `estimateStrength` makes of a
 * spread of passphrases, so the phone's port (E183, `runova_sync::strength`) judges the first key
 * of an account the same way the desktop does. Run with `-u` after a change to the estimate.
 */
const SAMPLES = [
  '',
  'a',
  'password',
  'Password1!',
  'password1234',
  'p@ssw0rd2024!',
  'aaaaaaaaaaaa',
  'abcdefghijkl',
  '123456789012',
  'qwertyuiopas',
  'asdfghjkl;12',
  'poiuytrewqlk',
  'summer2024!!',
  '12/03/1998ab',
  'iloveyou1234',
  'correct horse battery staple',
  'violet lantern orbit 42',
  'copper meadow quartz 17',
  'Tr0ub4dor&3xyz',
  'xK9#mQ2$vL7!',
  'zebra-ocean-violin-copper',
  'ZEBRA OCEAN VIOLIN',
  'énergie solaire forte 7',
  'ключ доступа надежный',
  '日本語のパスフレーズです',
  'emoji 🔑🔒🗝️ keys here',
  'abcdabcdabcdabcd',
  '1q2w3e4r5t6y',
  'dragon!!',
  '!!dragon!!2020',
  'zyxwvutsrqpo',
  '987654321098',
  'Mississippi river 1',
  'a1b2c3d4e5f6g7h8',
  'thequickbrownfoxjumps',
];

describe('strength vectors', () => {
  it('writes what the desktop makes of each sample', async () => {
    const file = {
      description:
        'estimateStrength (packages/core/src/vault/strength.ts) with no context: the bits and score of each sample, ' +
        'and the common passwords. Written by strengthVectors.test.ts; the phone replays it.',
      common: [...COMMON_PASSWORDS],
      cases: SAMPLES.map((input) => {
        const result = estimateStrength(input);
        return { input, bits: result.bits, score: result.score };
      }),
    };
    await expect(`${JSON.stringify(file, null, 2)}\n`).toMatchFileSnapshot(
      '../../../protocol/test-vectors/strength-v1.json',
    );
  });
});
