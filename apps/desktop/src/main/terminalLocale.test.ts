import { describe, expect, it } from 'vitest';
import { macTerminalLang } from './terminalLocale';

const known = (locale: string): boolean =>
  ['en_US.UTF-8', 'fa_IR.UTF-8', 'zh_CN.UTF-8'].includes(locale);

describe('macTerminalLang', () => {
  it('follows the language and region of the Mac', () => {
    expect(macTerminalLang({}, 'fa-IR', known)).toBe('fa_IR.UTF-8');
    expect(macTerminalLang({ LANG: '' }, 'zh-Hans-CN', known)).toBe('zh_CN.UTF-8');
  });

  it('falls back to one every Mac has when there is none for that pair', () => {
    expect(macTerminalLang({}, 'en-IR', known)).toBe('en_US.UTF-8');
    expect(macTerminalLang({}, 'fa', known)).toBe('en_US.UTF-8');
    expect(macTerminalLang({}, '', known)).toBe('en_US.UTF-8');
  });

  it('leaves a locale the person set alone', () => {
    expect(macTerminalLang({ LANG: 'C' }, 'fa-IR', known)).toBeNull();
    expect(macTerminalLang({ LC_ALL: 'de_DE.UTF-8' }, 'fa-IR', known)).toBeNull();
    expect(macTerminalLang({ LC_CTYPE: 'UTF-8' }, 'fa-IR', known)).toBeNull();
  });
});
