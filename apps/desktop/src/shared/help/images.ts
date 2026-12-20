/// <reference types="vite/client" />
import sizes from './images.json';

/**
 * The pictures in the Help articles. An article puts one under a section as
 * `![What it shows](images/name.webp)`; the files live in ./images and are bundled at build time.
 * images.json holds each picture's size, so the page keeps its room before the picture loads and a
 * link to a heading lands in the right place. The website reads the same folder and the same file.
 */

export interface HelpImageSize {
  width: number;
  height: number;
}

export const HELP_IMAGE_SIZES: Readonly<Record<string, HelpImageSize>> = sizes;

const files = import.meta.glob<string>('./images/*.webp', {
  query: '?url',
  import: 'default',
  eager: true,
});

const urls = new Map(Object.entries(files).map(([path, url]) => [path.replace(/^.*\//, ''), url]));

/** The file name of a picture as an article writes it (`images/name.webp`), or null. */
export function helpImageName(src: string | undefined): string | null {
  const match = /^(?:\.\/)?images\/([a-z0-9][a-z0-9-]*\.webp)$/.exec(src ?? '');
  return match ? match[1]! : null;
}

export interface HelpImage extends HelpImageSize {
  url: string;
}

/** The bundled picture an article points at, or null when there is no such picture. */
export function helpImage(src: string | undefined): HelpImage | null {
  const name = helpImageName(src);
  const url = name ? urls.get(name) : undefined;
  const size = name ? HELP_IMAGE_SIZES[name] : undefined;
  return url && size ? { url, ...size } : null;
}
