/**
 * Puts the installer of Runova Mail together. Used by scripts/mail-install.mjs, and by runovahq.com,
 * which hands it out at /mail/install.sh.
 */

/** It goes into a shell script, so it is nothing but a version. */
const VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}(-[0-9a-z.]{1,30})?$/;

const clean = (text) => text.replaceAll('\r\n', '\n').trimEnd();

/**
 * @param {string} version The version it installs, which is also the tag of the image.
 * @param {{ template: string, compose: string, command: string, garageImage: string }} parts The files next to this one.
 * @returns {string}
 */
export function buildInstaller(version, parts) {
  if (!VERSION.test(version) || version.includes('\n')) {
    throw new Error(`${version} is not a version.`);
  }
  const fill = {
    VERSION: version,
    GARAGE_IMAGE: clean(parts.garageImage),
    COMPOSE: clean(parts.compose),
    COMMAND: clean(parts.command),
  };
  const script = clean(parts.template).replace(/@([A-Z_]+)@/g, (whole, name) => {
    if (!Object.hasOwn(fill, name)) throw new Error(`The template asks for ${whole}.`);
    return fill[name];
  });
  return `${script}\n`;
}
