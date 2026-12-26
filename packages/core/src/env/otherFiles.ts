import { isEnvFileName } from './dotenv.js';

/**
 * Files kept for an environment that are not env files: a signing keystore, a certificate, a
 * service account key, google-services.json. Any bytes will do, so nothing here looks inside.
 */

/** Signing and config files are a few KB; this leaves room without letting the store grow huge. */
export const MAX_OTHER_FILE_BYTES = 5 * 1024 * 1024;

/** What Windows reads as a device rather than a file, whatever the extension. */
const RESERVED_NAME = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i;

/**
 * A bare file name that every system can write: no folders, so it can be joined onto a folder
 * without leaving it. Env files are refused, since they have a list of their own that deploys use.
 */
export function isOtherFileName(name: string): boolean {
  if (name.length === 0 || name.length > 200 || isEnvFileName(name)) return false;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it refuses
  if (/[\\/:*?"<>|\u0000-\u001f\u007f]/.test(name)) return false;
  // Covers `.` and `..`, and names Windows would quietly write without their last character.
  if (/[. ]$/.test(name)) return false;
  return !RESERVED_NAME.test(name);
}

export type OtherFileKind =
  'keystore' | 'certificate' | 'key' | 'profile' | 'config' | 'archive' | 'file';

export const OTHER_FILE_KIND_LABELS: Record<OtherFileKind, string> = {
  keystore: 'Keystore',
  certificate: 'Certificate',
  key: 'Private key',
  profile: 'Provisioning profile',
  config: 'Config file',
  archive: 'Archive',
  file: 'File',
};

const EXTENSIONS: Record<Exclude<OtherFileKind, 'file'>, readonly string[]> = {
  keystore: ['jks', 'keystore', 'bks', 'p12', 'pfx'],
  certificate: ['pem', 'crt', 'cer', 'der', 'ca-bundle'],
  key: ['key', 'p8', 'ppk', 'asc', 'gpg'],
  profile: ['mobileprovision', 'provisionprofile'],
  config: ['json', 'yaml', 'yml', 'toml', 'ini', 'conf', 'properties', 'plist', 'xml', 'config'],
  archive: ['zip', 'tar', 'gz', 'tgz', '7z', 'rar'],
};

/** What a file most likely is, from its name alone, for its icon and label. */
export function otherFileKind(fileName: string): OtherFileKind {
  const name = fileName.toLowerCase();
  if (/^id_[a-z0-9]+$/.test(name)) return 'key';
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return 'file';
  const extension = name.slice(dot + 1);
  for (const [kind, extensions] of Object.entries(EXTENSIONS)) {
    if (extensions.includes(extension)) return kind as OtherFileKind;
  }
  return 'file';
}
