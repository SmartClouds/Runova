/**
 * How the colors a board names are drawn. The server only knows the names. Labels and covers are
 * the same in every theme, so a board looks alike for the whole team; `ink` is the text on them.
 */
export interface BoardColor {
  name: string;
  label: string;
  solid: string;
  ink: string;
}

export const LABEL_COLORS: readonly BoardColor[] = [
  { name: 'green', label: 'Green', solid: '#3ecf8e', ink: '#04261a' },
  { name: 'yellow', label: 'Yellow', solid: '#f2c94c', ink: '#2e2300' },
  { name: 'orange', label: 'Orange', solid: '#ff9f5a', ink: '#331600' },
  { name: 'red', label: 'Red', solid: '#ff7b72', ink: '#2e0502' },
  { name: 'purple', label: 'Purple', solid: '#b197fc', ink: '#150735' },
  { name: 'blue', label: 'Blue', solid: '#74a9ff', ink: '#03152f' },
  { name: 'sky', label: 'Sky', solid: '#63d2f0', ink: '#03262f' },
  { name: 'lime', label: 'Lime', solid: '#a9d65c', ink: '#1a2703' },
  { name: 'pink', label: 'Pink', solid: '#f58ccb', ink: '#380322' },
  { name: 'gray', label: 'Gray', solid: '#a3aab8', ink: '#12151c' },
];

const FALLBACK = LABEL_COLORS[LABEL_COLORS.length - 1] as BoardColor;

/** The color by its name. One this version does not know is gray. */
export const labelColor = (name: string | null): BoardColor =>
  LABEL_COLORS.find((color) => color.name === name) ?? FALLBACK;

export interface BoardBackground {
  name: string;
  label: string;
  /** A CSS `background-image` over `base`, dark enough for white text in any theme. */
  image: string;
  base: string;
}

const glow = (at: string, color: string, size = '65%'): string =>
  `radial-gradient(circle at ${at}, ${color}, transparent ${size})`;

const tint = (from: string, to: string): string => `linear-gradient(155deg, ${from}, ${to})`;

/** A new board's background: Runova's own green, lit by the accent. */
export const DEFAULT_BACKGROUND = 'runova';

/** A new board's first, then the plain colors, then the ones with light in them. */
export const BACKGROUNDS: readonly BoardBackground[] = [
  {
    name: DEFAULT_BACKGROUND,
    label: 'Runova',
    image: `${glow('85% 0%', '#00e67333')}, ${tint('#0b3d29', '#07130e')}`,
    base: '#07130e',
  },
  { name: 'slate', label: 'Slate', image: tint('#262b36', '#15181f'), base: '#15181f' },
  { name: 'ocean', label: 'Ocean', image: tint('#154a7d', '#0b2745'), base: '#0b2745' },
  { name: 'plum', label: 'Plum', image: tint('#543073', '#29163d'), base: '#29163d' },
  { name: 'ember', label: 'Ember', image: tint('#7d3222', '#3b1510'), base: '#3b1510' },
  { name: 'sand', label: 'Sand', image: tint('#6b5331', '#342817'), base: '#342817' },
  {
    name: 'dawn',
    label: 'Dawn',
    image: `${glow('85% 0%', '#e0785a99')}, ${glow('10% 100%', '#8a3f8acc')}, ${tint('#4a2f63', '#241a3d')}`,
    base: '#241a3d',
  },
  {
    name: 'aurora',
    label: 'Aurora',
    image: `${glow('20% 0%', '#1fb98799')}, ${glow('90% 30%', '#2f6fd699')}, ${tint('#10303a', '#0a1826')}`,
    base: '#0a1826',
  },
  {
    name: 'dusk',
    label: 'Dusk',
    image: `${glow('50% 110%', '#d1604f99')}, ${glow('0% 0%', '#3b4cb8b3')}, ${tint('#232a5c', '#15152f')}`,
    base: '#15152f',
  },
  {
    name: 'lagoon',
    label: 'Lagoon',
    image: `${glow('80% 10%', '#22b8c999')}, ${glow('10% 90%', '#1c6f9ecc')}, ${tint('#0f3f55', '#08202f')}`,
    base: '#08202f',
  },
  {
    name: 'meadow',
    label: 'Meadow',
    image: `${glow('15% 10%', '#8fbf4a80')}, ${glow('90% 90%', '#1f8a6299')}, ${tint('#24502f', '#10261a')}`,
    base: '#10261a',
  },
  {
    name: 'nebula',
    label: 'Nebula',
    image: `${glow('75% 20%', '#c04fb599')}, ${glow('15% 80%', '#5a4be0b3')}, ${tint('#2c1d57', '#130e2b')}`,
    base: '#130e2b',
  },
];

export const background = (name: string): BoardBackground =>
  BACKGROUNDS.find((each) => each.name === name) ?? (BACKGROUNDS[0] as BoardBackground);

/** A person's circle: the same color for the same person everywhere, and their initials. */
export function avatar(userId: number, name: string): { initials: string; color: BoardColor } {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = [parts[0], parts.length > 1 ? parts[parts.length - 1] : undefined]
    .map((part) => (part ? [...part][0] : ''))
    .join('');
  // Gray is for nobody in particular, so nobody gets it.
  const color = LABEL_COLORS[Math.abs(userId * 7) % (LABEL_COLORS.length - 1)] as BoardColor;
  return { initials: letters.toUpperCase() || '?', color };
}
