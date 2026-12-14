#!/usr/bin/env node
// Writes the TypeScript types of the mail server's API (E160) from its OpenAPI snapshot, so the
// screens cannot drift from the server. `--check` fails when the file is old.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const at = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
export const SNAPSHOT = at('apps/mail/server/tests/Runova.Mail.Tests/Snapshots/openapi-v1.json');
export const TYPES = at('packages/mail-ui/src/api/types.ts');

/** What a person sends may leave out whatever may be null. What the server sends is all there. */
const isSent = (name) => name.endsWith('Request');

function typeOf(schema) {
  if (schema.$ref) return schema.$ref.split('/').at(-1);
  if (schema.oneOf) return union(schema.oneOf.map(typeOf));
  const kinds = [schema.type ?? 'unknown'].flat();
  return union(
    kinds
      // .NET also reads a number from text, which nobody here sends.
      .filter(
        (kind) => !(kind === 'string' && (kinds.includes('integer') || kinds.includes('number'))),
      )
      .map((kind) => {
        if (kind === 'integer') return 'number';
        if (kind === 'array') {
          const item = typeOf(schema.items);
          return item.includes('|') ? `(${item})[]` : `${item}[]`;
        }
        return kind;
      }),
  );
}

const union = (types) =>
  [...new Set(types)].sort((a, b) => Number(a === 'null') - Number(b === 'null')).join(' | ');

export function typesFrom(document) {
  const used = new Set(JSON.stringify(document.paths).match(/(?<=#\/components\/schemas\/)\w+/g));
  // And what those are made of.
  for (const name of used) {
    for (const inner of JSON.stringify(document.components.schemas[name]).match(
      /(?<=#\/components\/schemas\/)\w+/g,
    ) ?? []) {
      used.add(inner);
    }
  }
  const parts = [...used]
    .filter((name) => document.components.schemas[name].properties)
    .sort()
    .map((name) => {
      const lines = Object.entries(document.components.schemas[name].properties).map(
        ([property, schema]) => {
          const type = typeOf(schema);
          const optional = isSent(name) && type.includes('null') ? '?' : '';
          return `  ${property}${optional}: ${type};`;
        },
      );
      return `export interface ${name} {\n${lines.join('\n')}\n}\n`;
    });
  return `// Written by scripts/mail-api-types.mjs from the mail server's OpenAPI snapshot. Do not edit.\n\n${parts.join('\n')}`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const text = typesFrom(JSON.parse(readFileSync(SNAPSHOT, 'utf8')));
  if (!process.argv.includes('--check')) {
    writeFileSync(TYPES, text);
  } else if (readFileSync(TYPES, 'utf8').replaceAll('\r\n', '\n') !== text) {
    console.error('The types of the mail API are old. Run: node scripts/mail-api-types.mjs');
    process.exitCode = 1;
  }
}
