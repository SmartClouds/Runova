import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HELP_IMAGE_SIZES, helpImageName } from './images';
import { HELP_IMAGE_LINE } from './parse';
import { webpSize } from './webpSize';

/**
 * The pictures in the Help articles, checked the way a reviewer would: every picture an article
 * shows exists and says what it shows, no file sits unused, each one's size is on record, and all
 * of them together stay small, since every installer and the website carry them.
 */

const helpDir = __dirname;
const articleDir = join(helpDir, 'articles');
const imageDir = join(helpDir, 'images');

const MAX_FILE = 150 * 1024;
const MAX_TOTAL = 15 * 1024 * 1024;

interface Picture {
  article: string;
  alt: string;
  src: string;
}

function picturesIn(article: string): Picture[] {
  const raw = readFileSync(join(articleDir, article), 'utf-8');
  const found: Picture[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const match = HELP_IMAGE_LINE.exec(line);
    if (match) found.push({ article, alt: match[1]!, src: match[2]! });
    else if (/!\[/.test(line)) throw new Error(`${article}: a picture must have a line of its own`);
  }
  return found;
}

const articles = readdirSync(articleDir).filter((name) => name.endsWith('.md'));
const pictures = articles.flatMap(picturesIn);
const files = (() => {
  try {
    return readdirSync(imageDir).filter((name) => !name.startsWith('.'));
  } catch {
    return [];
  }
})();

describe('Help pictures', () => {
  it('points only at WebP files in the images folder that exist', () => {
    for (const picture of pictures) {
      const name = helpImageName(picture.src);
      expect(name, `${picture.article}: ${picture.src}`).not.toBeNull();
      expect(files, `${picture.article}: ${picture.src}`).toContain(name);
    }
  });

  it('says what each picture shows, in the house style', () => {
    for (const picture of pictures) {
      expect(picture.alt.trim().length, `${picture.article}: ${picture.src}`).toBeGreaterThan(15);
      expect(picture.alt).not.toContain(String.fromCharCode(0x2014));
    }
  });

  it('keeps no file that no article shows', () => {
    const used = new Set(pictures.map((picture) => helpImageName(picture.src)));
    expect(files.filter((name) => !used.has(name))).toEqual([]);
  });

  it('keeps every file a WebP whose size images.json has right', () => {
    expect(Object.keys(HELP_IMAGE_SIZES).sort()).toEqual([...files].sort());
    for (const name of files) {
      expect(name).toMatch(/^[a-z0-9][a-z0-9-]*\.webp$/);
      const size = webpSize(readFileSync(join(imageDir, name)));
      expect(size, name).toEqual(HELP_IMAGE_SIZES[name]);
    }
  });

  it('keeps each file and all of them together small', () => {
    let total = 0;
    for (const name of files) {
      const bytes = statSync(join(imageDir, name)).size;
      expect(bytes, name).toBeLessThanOrEqual(MAX_FILE);
      total += bytes;
    }
    expect(total).toBeLessThanOrEqual(MAX_TOTAL);
  });
});

describe('webpSize', () => {
  const header = (chunk: string, body: number[]): Uint8Array =>
    Uint8Array.from([
      ...Buffer.from('RIFF'),
      0,
      0,
      0,
      0,
      ...Buffer.from('WEBP'),
      ...Buffer.from(chunk),
      0,
      0,
      0,
      0,
      ...body,
      ...new Array(16).fill(0),
    ]);

  it('reads a lossy picture', () => {
    // Frame tag, start code, then 1200 and 700 as 14-bit little-endian numbers.
    const bytes = header('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, 0xb0, 0x04, 0xbc, 0x02]);
    expect(webpSize(bytes)).toEqual({ width: 1200, height: 700 });
  });

  it('reads an extended picture', () => {
    // Flags and reserved bytes, then width-1 and height-1 as 24-bit numbers.
    const bytes = header('VP8X', [0, 0, 0, 0, 0xaf, 0x04, 0, 0xbb, 0x02, 0]);
    expect(webpSize(bytes)).toEqual({ width: 1200, height: 700 });
  });

  it('reads a lossless picture', () => {
    const bits = 1199 | (699 << 14);
    const bytes = header('VP8L', [
      0x2f,
      bits & 0xff,
      (bits >> 8) & 0xff,
      (bits >> 16) & 0xff,
      (bits >>> 24) & 0xff,
    ]);
    expect(webpSize(bytes)).toEqual({ width: 1200, height: 700 });
  });

  it('refuses anything that is not a WebP', () => {
    expect(webpSize(new Uint8Array(40))).toBeNull();
    expect(webpSize(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
  });
});
