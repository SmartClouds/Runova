import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { SNAPSHOT, TYPES, typesFrom } from './mail-api-types.mjs';

test('the types are those of the server as it is now', () => {
  assert.equal(
    readFileSync(TYPES, 'utf8').replaceAll('\r\n', '\n'),
    typesFrom(JSON.parse(readFileSync(SNAPSHOT, 'utf8'))),
  );
});

test('they say what may be null, what may be left out and what is a list', () => {
  const text = typesFrom({
    paths: {
      '/x': { $ref: '#/components/schemas/ADto' },
      '/y': { $ref: '#/components/schemas/ARequest' },
    },
    components: {
      schemas: {
        ADto: {
          properties: {
            count: { type: ['integer', 'string'] },
            at: { type: ['null', 'integer', 'string'] },
            inner: { oneOf: [{ type: 'null' }, { $ref: '#/components/schemas/Inner' }] },
            names: { type: 'array', items: { type: 'string' } },
          },
        },
        ARequest: { properties: { name: { type: ['null', 'string'] }, on: { type: 'boolean' } } },
        Inner: { properties: { name: { type: 'string' } } },
        Unused: { properties: { secret: { type: 'string' } } },
      },
    },
  });

  assert.ok(
    text.includes(
      'interface ADto {\n  count: number;\n  at: number | null;\n  inner: Inner | null;\n  names: string[];\n}',
    ),
  );
  assert.ok(text.includes('interface ARequest {\n  name?: string | null;\n  on: boolean;\n}'));
  assert.ok(text.includes('interface Inner {'));
  assert.ok(!text.includes('Unused'));
});

test('they have every request of Cloudflare and of signing in apart', () => {
  const types = readFileSync(TYPES, 'utf8');
  assert.match(types, /interface CloudflareTokenRequest \{\n {2}token\?: string \| null;\n\}/);
  assert.match(types, /interface TokenRequest \{\n {2}email\?/);
});
