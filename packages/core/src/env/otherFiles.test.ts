import { describe, expect, it } from 'vitest';
import { isOtherFileName, OTHER_FILE_KIND_LABELS, otherFileKind } from './otherFiles.js';

describe('isOtherFileName', () => {
  it('takes the bare names people keep next to their env files', () => {
    for (const name of [
      'upload-keystore.jks',
      'google-services.json',
      'AuthKey_ABC123.p8',
      'My App.mobileprovision',
      'id_ed25519',
      '.npmrc',
      'کلید.jks',
    ]) {
      expect(isOtherFileName(name), name).toBe(true);
    }
  });

  it('refuses env files, which have a list of their own', () => {
    expect(isOtherFileName('.env')).toBe(false);
    expect(isOtherFileName('.env.production')).toBe(false);
  });

  it('refuses anything that is not one plain file name on every system', () => {
    for (const name of [
      '',
      '.',
      '..',
      '../id_rsa',
      'keys/app.jks',
      String.raw`keys\app.jks`,
      'C:app.jks',
      'app.jks\0.txt',
      'app\n.jks',
      'what?.jks',
      'app.jks.',
      'app.jks ',
      'NUL',
      'con.txt',
      'x'.repeat(201),
    ]) {
      expect(isOtherFileName(name), JSON.stringify(name)).toBe(false);
    }
  });
});

describe('otherFileKind', () => {
  it('names the common kinds by extension, in any case', () => {
    expect(otherFileKind('upload.JKS')).toBe('keystore');
    expect(otherFileKind('release.keystore')).toBe('keystore');
    expect(otherFileKind('dist.p12')).toBe('keystore');
    expect(otherFileKind('server.crt')).toBe('certificate');
    expect(otherFileKind('chain.pem')).toBe('certificate');
    expect(otherFileKind('AuthKey.p8')).toBe('key');
    expect(otherFileKind('id_ed25519')).toBe('key');
    expect(otherFileKind('App.mobileprovision')).toBe('profile');
    expect(otherFileKind('google-services.json')).toBe('config');
    expect(otherFileKind('keystore.properties')).toBe('config');
    expect(otherFileKind('.npmrc')).toBe('file');
    expect(otherFileKind('notes')).toBe('file');
  });

  it('has a label for each kind', () => {
    expect(OTHER_FILE_KIND_LABELS.keystore).toBe('Keystore');
    expect(OTHER_FILE_KIND_LABELS.file).toBe('File');
  });
});
