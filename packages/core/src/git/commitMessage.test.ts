import { describe, expect, it } from 'vitest';
import {
  buildCommitMessagePrompt,
  DEFAULT_COMMIT_MESSAGE_SETTINGS,
  normalizeCommitMessageSettings,
  wrapCommitMessageBody,
} from './commitMessage.js';

describe('commit message prompt', () => {
  it('uses the conventional style by default', () => {
    const prompt = buildCommitMessagePrompt(DEFAULT_COMMIT_MESSAGE_SETTINGS, 'Diff: x');
    expect(prompt).toContain('Conventional Commits');
    expect(prompt).toContain('under 72 characters');
    expect(prompt.endsWith('Diff: x')).toBe(true);
  });

  it('adds the user instructions, or uses only them for custom', () => {
    const extra = buildCommitMessagePrompt(
      { ...DEFAULT_COMMIT_MESSAGE_SETTINGS, instructions: 'Mention the ticket id.' },
      'x',
    );
    expect(extra).toContain('Conventional Commits');
    expect(extra).toContain('Mention the ticket id.');

    const custom = buildCommitMessagePrompt(
      { ...DEFAULT_COMMIT_MESSAGE_SETTINGS, style: 'custom', instructions: 'Write in German.' },
      'x',
    );
    expect(custom).not.toContain('Conventional Commits');
    expect(custom).toContain('Write in German.');
  });

  it('can forbid a body', () => {
    const prompt = buildCommitMessagePrompt(
      { ...DEFAULT_COMMIT_MESSAGE_SETTINGS, includeBody: false },
      'x',
    );
    expect(prompt).toContain('only the summary line');
    expect(prompt).not.toContain('Wrap every line');
  });

  it('asks for a wrapped body whenever there can be one', () => {
    for (const style of ['conventional', 'plain', 'detailed', 'custom'] as const) {
      const prompt = buildCommitMessagePrompt({ ...DEFAULT_COMMIT_MESSAGE_SETTINGS, style }, 'x');
      expect(prompt).toContain('Wrap every line of the body at 72 characters.');
    }
  });

  it('repairs stored settings', () => {
    expect(
      normalizeCommitMessageSettings({ style: 'odd', maxSubjectLength: 5, cliId: '' }),
    ).toEqual(DEFAULT_COMMIT_MESSAGE_SETTINGS);
  });
});

describe('wrapCommitMessageBody', () => {
  const long =
    'Uploads are sent in chunks and a restore first takes a backup of what is there now. ';

  it('wraps a long paragraph without losing a word or touching the summary and trailers', () => {
    const summary = `feat(backup): ${'a'.repeat(100)} b`;
    const trailer = `Co-Authored-By: ${'Some Name '.repeat(10)}<noreply@example.com>`;
    const body = long.repeat(3).trim();
    const lines = wrapCommitMessageBody(`${summary}\n\n${body}\n\n${trailer}`).split('\n');
    expect(lines[0]).toBe(summary);
    expect(lines[1]).toBe('');
    expect(lines.at(-1)).toBe(trailer);
    const wrapped = lines.slice(2, -2);
    expect(wrapped.length).toBeGreaterThan(1);
    expect(wrapped.every((line) => line.length <= 72)).toBe(true);
    expect(wrapped.join(' ')).toBe(body);
  });

  it('lines the rest of a bullet up with its text', () => {
    const lines = wrapCommitMessageBody(`fix: x\n\n- ${long.repeat(2).trim()}\n- short`).split(
      '\n',
    );
    expect(lines[2]).toMatch(/^- Uploads/);
    expect(lines[3]).toMatch(/^ {2}\S/);
    expect(lines.at(-1)).toBe('- short');
  });

  it('leaves lines of up to 100 characters alone and wraps the one after that', () => {
    const fits = `fix: x\n\n${'a'.repeat(49)} ${'b'.repeat(50)}`;
    expect(wrapCommitMessageBody(fits)).toBe(fits);
    expect(wrapCommitMessageBody(`${fits}b`)).toBe(
      `fix: x\n\n${'a'.repeat(49)}\n${'b'.repeat(51)}`,
    );
  });

  it('keeps a long URL whole, and the summary inside a code fence', () => {
    const url = `https://example.com/${'a'.repeat(120)}`;
    expect(wrapCommitMessageBody(`fix: x\n\nSee ${url} for more`)).toBe(
      `fix: x\n\nSee\n${url}\nfor more`,
    );
    const fenced = `\`\`\`\nfix: ${long.repeat(2).trim()}\n\`\`\``;
    expect(wrapCommitMessageBody(fenced)).toBe(fenced);
  });
});
