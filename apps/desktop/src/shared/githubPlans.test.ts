import { describe, expect, it } from 'vitest';
import {
  GITHUB_PLAN_INCLUDED_COMPUTE,
  normalizeGithubPlan,
  runnerFamily,
  runnerLabel,
} from './githubPlans';

describe('normalizeGithubPlan', () => {
  it('gives each GitHub plan its label and included Actions compute', () => {
    expect(normalizeGithubPlan('free', 'organization')).toEqual({
      key: 'free',
      label: 'Free',
      includedUsd: 12,
    });
    expect(normalizeGithubPlan('free', 'user')).toEqual({
      key: 'free',
      label: 'Free',
      includedUsd: 12,
    });
    expect(normalizeGithubPlan('pro', 'user')).toEqual({
      key: 'pro',
      label: 'Pro',
      includedUsd: 18,
    });
    expect(normalizeGithubPlan('team', 'organization')).toEqual({
      key: 'team',
      label: 'Team',
      includedUsd: 18,
    });
    expect(normalizeGithubPlan('enterprise', 'organization')).toEqual({
      key: 'enterprise',
      label: 'Enterprise',
      includedUsd: 300,
    });
  });

  it('reads the names GitHub has used over the years, in any case', () => {
    expect(normalizeGithubPlan('Business', 'organization')?.key).toBe('team');
    expect(normalizeGithubPlan('TEAM', 'organization')?.key).toBe('team');
    expect(normalizeGithubPlan('business_plus', 'organization')?.key).toBe('enterprise');
    expect(normalizeGithubPlan('enterprise_cloud', 'organization')?.key).toBe('enterprise');
    expect(normalizeGithubPlan('developer', 'user')?.key).toBe('pro');
    expect(normalizeGithubPlan(' free ', 'user')?.key).toBe('free');
  });

  it('keeps an unknown plan by name without guessing its allowance', () => {
    expect(normalizeGithubPlan('medium', 'organization')).toEqual({
      key: 'unknown',
      label: 'Medium',
      includedUsd: null,
    });
  });

  it('says nothing about a plan GitHub did not return', () => {
    expect(normalizeGithubPlan(undefined, 'organization')).toBeNull();
    expect(normalizeGithubPlan(null, 'user')).toBeNull();
    expect(normalizeGithubPlan('   ', 'user')).toBeNull();
  });

  it('matches the table GitHub publishes', () => {
    expect(GITHUB_PLAN_INCLUDED_COMPUTE).toEqual({ free: 12, pro: 18, team: 18, enterprise: 300 });
  });
});

describe('runnerFamily', () => {
  it('groups the Actions SKUs by operating system', () => {
    expect(runnerFamily('actions_linux')).toBe('linux');
    expect(runnerFamily('actions_linux_slim')).toBe('linux');
    expect(runnerFamily('actions_linux_arm')).toBe('linux');
    expect(runnerFamily('actions_linux_16_core')).toBe('linux');
    expect(runnerFamily('actions_windows')).toBe('windows');
    expect(runnerFamily('actions_windows_arm')).toBe('windows');
    expect(runnerFamily('Actions_MacOS')).toBe('macos');
    expect(runnerFamily('actions_macos_12_core')).toBe('macos');
    expect(runnerFamily('actions_storage')).toBe('other');
    expect(runnerFamily('')).toBe('other');
  });
});

describe('runnerLabel', () => {
  it('names the standard runners the way GitHub describes them', () => {
    expect(runnerLabel('actions_linux')).toBe('Linux 2-core');
    expect(runnerLabel('actions_linux_slim')).toBe('Linux 1-core');
    expect(runnerLabel('actions_linux_arm')).toBe('Linux 2-core arm64');
    expect(runnerLabel('actions_windows')).toBe('Windows 2-core');
    expect(runnerLabel('actions_windows_arm')).toBe('Windows 2-core arm64');
    expect(runnerLabel('actions_macos')).toBe('macOS');
  });

  it('spells out larger runners from the SKU', () => {
    expect(runnerLabel('actions_linux_16_core')).toBe('Linux 16-core');
    expect(runnerLabel('actions_windows_8_core_arm')).toBe('Windows 8-core arm64');
    expect(runnerLabel('actions_macos_12_core')).toBe('macOS 12-core');
    expect(runnerLabel('actions_linux_4_core_gpu')).toBe('Linux 4-core GPU');
  });

  it('falls back to a readable form of anything else', () => {
    expect(runnerLabel('actions_custom_image_storage')).toBe('Custom image storage');
    expect(runnerLabel('')).toBe('Other');
  });
});
