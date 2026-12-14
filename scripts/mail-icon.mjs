/**
 * Draws Runova Mail's icon and logo in every size the phones and webmail need (E163):
 *
 *   node scripts/mail-icon.mjs
 *
 * The output is committed. Run it again only when the drawing below changes.
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = createRequire(join(repo, 'apps/desktop/package.json'))('@playwright/test');

// Everything is drawn in a 1024 square, the mark inside the middle 620 or so.
const star = (x, y, r) => {
  const k = r * 0.16;
  return `M${x} ${y - r} C${x + k * 0.5} ${y - k * 1.9} ${x + k * 1.9} ${y - k * 0.5} ${x + r} ${y} C${x + k * 1.9} ${y + k * 0.5} ${x + k * 0.5} ${y + k * 1.9} ${x} ${y + r} C${x - k * 0.5} ${y + k * 1.9} ${x - k * 1.9} ${y + k * 0.5} ${x - r} ${y} C${x - k * 1.9} ${y - k * 0.5} ${x - k * 0.5} ${y - k * 1.9} ${x} ${y - r}Z`;
};
const defs = (steel) => `<defs>
<linearGradient id="steel" x1="0" y1="0" x2="0.25" y2="1"><stop offset="0" stop-color="${steel[0]}"/><stop offset=".5" stop-color="${steel[1]}"/><stop offset="1" stop-color="${steel[2]}"/></linearGradient>
<linearGradient id="flap" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${steel[0]}"/><stop offset="1" stop-color="${steel[3]}"/></linearGradient>
<linearGradient id="green" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#067a36"/><stop offset=".55" stop-color="#12b657"/><stop offset="1" stop-color="#5df08f"/></linearGradient>
<linearGradient id="edge" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#067a36"/><stop offset="1" stop-color="#39e07a"/></linearGradient>
<filter id="glow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="13" result="b"/><feColorMatrix in="b" type="matrix" values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 .42 0"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>
<filter id="star" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="20" result="b"/><feColorMatrix in="b" type="matrix" values="0 0 0 0 .07 0 0 0 0 .85 0 0 0 0 .35 0 0 0 .75 0"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>
<mask id="cut"><rect width="1024" height="1024" fill="#fff"/><path d="${star(754, 350, 156)}" fill="#000" stroke="#000" stroke-width="34" stroke-linejoin="round"/></mask>
</defs>`;
const mark = `<g>
 <g mask="url(#cut)">
  <g filter="url(#glow)">
   <path d="M196 402 L196 690 Q196 730 236 730 L788 730 Q828 730 828 690 L828 402 L560 610 Q512 646 464 610Z" fill="url(#steel)"/>
   <path d="M222 318 L802 318 Q822 318 822 336 L540 556 Q512 577 484 556 L202 336 Q202 318 222 318Z" fill="url(#flap)"/>
  </g>
  <path d="M196 366 L484 590 Q512 611 540 590 L828 366 L828 384 L548 602 Q512 629 476 602 L196 384Z" fill="url(#edge)"/>
 </g>
 <path d="${star(754, 350, 150)}" fill="url(#green)" filter="url(#star)"/>
 <path d="M754 200 C760 293 811 341 904 350 C811 346 766 345 754 350Z" fill="#b6ffd0" opacity=".55"/>
</g>`;
const LIGHT_STEEL = ['#ffffff', '#dcdee0', '#8d9194', '#b9bdc0'];
const DARK_STEEL = ['#5b6266', '#3a4043', '#1a1e20', '#33393c'];
const svg = (size, inner, steel = LIGHT_STEEL) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1024 1024">${defs(steel)}${inner}</svg>`;
const at = (scale) =>
  `<g transform="translate(512 512) scale(${scale}) translate(-536 -482)">${mark}</g>`;
const black = (r, inset = 0) =>
  `<rect x="${inset}" y="${inset}" width="${1024 - 2 * inset}" height="${1024 - 2 * inset}" rx="${r}" fill="#050807"/>`;
// In the status bar only the shape counts, in white.
const flat = `<g transform="translate(512 512) scale(1.26) translate(-530 -490)" fill="#fff"><g mask="url(#cut)"><path d="M196 420 L196 690 Q196 730 236 730 L788 730 Q828 730 828 690 L828 420 L560 628 Q512 664 464 628Z"/><path d="M222 318 L802 318 Q822 318 822 336 L540 556 Q512 577 484 556 L202 336 Q202 318 222 318Z"/></g><path d="${star(754, 350, 150)}"/></g>`;

const android = 'apps/mobile/android/mail/src/main/res';
const ios = 'apps/mobile/ios/RunovaMail/Assets.xcassets';
const web = 'apps/mail/web/public';
const files = [
  [`${ios}/AppIcon.appiconset/AppIcon.png`, 1024, black(0) + at(1.12)],
  [`${web}/icon-512.png`, 512, black(200, 62) + at(0.98)],
  [`${web}/favicon-32.png`, 32, black(200, 0) + at(1.16)],
  [`${web}/apple-touch-icon.png`, 180, black(0) + at(1.12)],
  ['apps/mobile/design/mail/mail_logo.png', 512, at(1.18)],
  ['apps/mobile/design/mail/mail_logo_light.png', 512, at(1.18), DARK_STEEL],
];
for (const [name, k] of [
  ['mdpi', 1],
  ['hdpi', 1.5],
  ['xhdpi', 2],
  ['xxhdpi', 3],
  ['xxxhdpi', 4],
]) {
  files.push([`${android}/mipmap-${name}/ic_launcher.png`, 48 * k, black(220, 40) + at(1.02)]);
  files.push([
    `${android}/mipmap-${name}/ic_launcher_round.png`,
    48 * k,
    black(512, 20) + at(0.94),
  ]);
  files.push([`${android}/mipmap-${name}/ic_launcher_foreground.png`, 108 * k, at(0.84)]);
  files.push([`${android}/drawable-${name}/ic_notification.png`, 24 * k, flat]);
}
const browser = await chromium.launch();
const page = await browser.newPage();
for (const [name, size, inner, steel] of files) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<style>body{margin:0}svg{display:block}</style>${svg(size, inner, steel)}`,
  );
  const path = join(repo, name);
  mkdirSync(dirname(path), { recursive: true });
  await page.screenshot({ path, omitBackground: true });
}
await browser.close();
