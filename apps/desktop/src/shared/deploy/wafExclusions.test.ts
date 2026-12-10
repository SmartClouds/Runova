import { describe, expect, it } from 'vitest';
import {
  covers,
  exclusionPathProblem,
  exclusionPreview,
  exclusionWords,
  isFirewallRuleId,
  sameExclusion,
} from './wafExclusions';

describe('exclusionWords', () => {
  it('says what each of the three forms lets through', () => {
    expect(exclusionWords({ ruleId: 942100, path: '/search' })).toBe(
      'Rule 942100 no longer checks requests under /search.',
    );
    expect(exclusionWords({ ruleId: 942100 })).toBe(
      'Rule 942100 no longer checks any request to this site.',
    );
    expect(exclusionWords({ path: '/hooks/stripe' })).toBe(
      'No rule checks requests under /hooks/stripe.',
    );
  });
});

describe('exclusionPreview', () => {
  it('shows the rule the core writes for each form, numbered after the ones before it', () => {
    expect(exclusionPreview({ ruleId: 942100, path: '/search' }, 0)).toBe(
      [
        '# Rule 942100 does not check requests under /search.',
        'SecRule REQUEST_FILENAME "@beginsWith /search" "id:1001,phase:1,pass,nolog,t:none,ctl:ruleRemoveById=942100"',
      ].join('\n'),
    );
    expect(exclusionPreview({ ruleId: 941100 }, 2)).toBe(
      [
        '# Rule 941100 does not check this site.',
        'SecAction "id:1003,phase:1,pass,nolog,t:none,ctl:ruleRemoveById=941100"',
      ].join('\n'),
    );
    expect(exclusionPreview({ path: '/hook' }, 1)).toBe(
      [
        '# Nothing under /hook is checked.',
        'SecRule REQUEST_FILENAME "@beginsWith /hook" "id:1002,phase:1,pass,nolog,t:none,ctl:ruleEngine=Off"',
      ].join('\n'),
    );
  });
});

describe('exclusionPathProblem', () => {
  it('takes plain absolute paths', () => {
    for (const path of ['/', '/search', '/wp-admin/admin-ajax.php', '/a/b/', '/api/v1:batch']) {
      expect(exclusionPathProblem(path)).toBeNull();
    }
  });

  it('refuses anything the core would refuse or that could break out of the rule', () => {
    for (const path of [
      '',
      'search',
      '/a b',
      '/a"b',
      '/a\\b',
      '/a\nb',
      '/../etc',
      '/a/./b',
      '/a//b',
      '/%2e%2e',
      "/x' OR '1'='1",
      `/${'a'.repeat(200)}`,
    ]) {
      expect(exclusionPathProblem(path), path).not.toBeNull();
    }
  });
});

describe('isFirewallRuleId', () => {
  it('takes only the Core Rule Set detection rules the core takes', () => {
    expect(isFirewallRuleId(942100)).toBe(true);
    expect(isFirewallRuleId(911000)).toBe(true);
    expect(isFirewallRuleId(956999)).toBe(true);
    expect(isFirewallRuleId(949110)).toBe(false);
    expect(isFirewallRuleId(1001)).toBe(false);
    expect(isFirewallRuleId(942100.5)).toBe(false);
  });
});

describe('covers', () => {
  it('matches the rule, or any rule, on a path that starts with the one excluded', () => {
    expect(covers({ ruleId: 942100, path: '/se' }, 942100, '/search')).toBe(true);
    expect(covers({ ruleId: 942100 }, 942100, '/anything')).toBe(true);
    expect(covers({ path: '/hook' }, 941100, '/hook/stripe')).toBe(true);
    expect(covers({ ruleId: 942100, path: '/search' }, 941100, '/search')).toBe(false);
    expect(covers({ path: '/hook' }, 941100, '/search')).toBe(false);
  });
});

describe('sameExclusion', () => {
  it('matches the same rule and path, with a missing one as its own value', () => {
    expect(sameExclusion({ ruleId: 1, path: '/a' }, { ruleId: 1, path: '/a' })).toBe(true);
    expect(sameExclusion({ ruleId: 1 }, { ruleId: 1, path: '/a' })).toBe(false);
    expect(sameExclusion({ path: '/a' }, { path: '/a' })).toBe(true);
  });
});
