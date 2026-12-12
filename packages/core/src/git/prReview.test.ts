import { describe, expect, it } from 'vitest';
import {
  buildFindingsReviewPrompt,
  buildRequestedReviewInstructions,
  commentableLines,
  MAX_REVIEW_FINDINGS,
  parseReviewFindings,
  planPullRequestReview,
  type ReviewFinding,
} from './prReview.js';

const DIFF = [
  'diff --git a/src/app.ts b/src/app.ts',
  'index 1111111..2222222 100644',
  '--- a/src/app.ts',
  '+++ b/src/app.ts',
  '@@ -1,4 +1,5 @@',
  ' import x from "x";',
  '-const a = 1;',
  '+const a = 2;',
  '+const b = 3;',
  ' ',
  ' export { a };',
  '@@ -20,2 +21,3 @@ function tail() {',
  ' tail();',
  '+more();',
  ' end();',
  '\\ No newline at end of file',
  'diff --git a/old/name.ts b/new/name.ts',
  'similarity index 90%',
  'rename from old/name.ts',
  'rename to new/name.ts',
  '--- a/old/name.ts',
  '+++ b/new/name.ts',
  '@@ -3 +3 @@',
  '-old();',
  '+renamed();',
  'diff --git a/gone.ts b/gone.ts',
  'deleted file mode 100644',
  '--- a/gone.ts',
  '+++ /dev/null',
  '@@ -1,2 +0,0 @@',
  '-one();',
  '-two();',
  'diff --git a/fresh.ts b/fresh.ts',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/fresh.ts',
  '@@ -0,0 +1,2 @@',
  '+first();',
  '+second();',
].join('\n');

function finding(overrides: Partial<ReviewFinding>): ReviewFinding {
  return {
    id: 'f1',
    path: 'src/app.ts',
    line: 2,
    severity: 'major',
    title: 'Wrong constant',
    body: 'a should stay 1.',
    ...overrides,
  };
}

describe('buildRequestedReviewInstructions', () => {
  it('names the pull request, its author and branches', () => {
    const text = buildRequestedReviewInstructions({
      number: 7,
      title: 'Add login',
      author: 'sara',
      repo: 'acme/app',
      head: 'feature/login',
      base: 'main',
    });
    expect(text).toContain('#7 "Add login"');
    expect(text).toContain('@sara');
    expect(text).toContain('acme/app');
    expect(text).toContain('feature/login into main');
    expect(text).toContain('Do not edit any files');
  });

  it('copes with a pull request whose author is gone', () => {
    const text = buildRequestedReviewInstructions({
      number: 7,
      title: 'T',
      author: null,
      repo: 'acme/app',
      head: 'h',
      base: 'b',
    });
    expect(text).not.toContain('@null');
  });
});

describe('buildFindingsReviewPrompt', () => {
  it('adds the diff and an answer format the user cannot remove', () => {
    const prompt = buildFindingsReviewPrompt('  Be strict.  ', DIFF);
    expect(prompt.startsWith('Be strict.')).toBe(true);
    expect(prompt).toContain('```diff\ndiff --git a/src/app.ts');
    expect(prompt).toContain('"findings"');
    expect(prompt).toContain('"severity"');
    expect(prompt.indexOf('```diff')).toBeLessThan(prompt.lastIndexOf('```json'));
  });
});

describe('parseReviewFindings', () => {
  it('reads the json block, numbers the findings and keeps the summary', () => {
    const text = [
      'Here is my review.',
      '```json',
      JSON.stringify({
        summary: 'Mostly fine.',
        findings: [
          { path: 'src/app.ts', line: 2, severity: 'blocker', title: 'Bug', body: 'Breaks a.' },
          { path: 'README.md', severity: 'nit', title: 'Typo', body: 'teh' },
        ],
      }),
      '```',
    ].join('\n');
    expect(parseReviewFindings(text)).toEqual({
      summary: 'Mostly fine.',
      findings: [
        {
          id: 'f1',
          path: 'src/app.ts',
          line: 2,
          severity: 'blocker',
          title: 'Bug',
          body: 'Breaks a.',
        },
        { id: 'f2', path: 'README.md', line: null, severity: 'nit', title: 'Typo', body: 'teh' },
      ],
    });
  });

  it('uses the last json block when the model thinks out loud first', () => {
    const text = [
      '```json',
      '{"summary":"draft","findings":[]}',
      '```',
      '```json',
      '{"summary":"final","findings":[]}',
      '```',
    ].join('\n');
    expect(parseReviewFindings(text)?.summary).toBe('final');
  });

  it('reads a bare object when there is no fence', () => {
    const text =
      'Sure. {"summary":"ok","findings":[{"path":"a.ts","line":"3","title":"x","body":"y"}]} Done.';
    expect(parseReviewFindings(text)).toEqual({
      summary: 'ok',
      findings: [{ id: 'f1', path: 'a.ts', line: 3, severity: 'minor', title: 'x', body: 'y' }],
    });
  });

  it('drops entries that are not findings and normalises the rest', () => {
    const text = JSON.stringify({
      summary: 5,
      findings: [
        null,
        'text',
        { path: '', title: 'no path', body: 'b' },
        { path: 'a.ts', title: '', body: '' },
        { path: './a.ts', line: -4, severity: 'CRITICAL', title: '  Spaced  ', body: 'B' },
        { path: 'b.ts', line: 2.5, severity: 'Major', body: 'only a body' },
      ],
    });
    expect(parseReviewFindings(text)).toEqual({
      summary: '',
      findings: [
        { id: 'f1', path: 'a.ts', line: null, severity: 'blocker', title: 'Spaced', body: 'B' },
        {
          id: 'f2',
          path: 'b.ts',
          line: null,
          severity: 'major',
          title: 'only a body',
          body: 'only a body',
        },
      ],
    });
  });

  it('keeps at most the cap', () => {
    const findings = Array.from({ length: MAX_REVIEW_FINDINGS + 5 }, (_, index) => ({
      path: 'a.ts',
      line: index + 1,
      title: `t${index}`,
      body: 'b',
    }));
    expect(parseReviewFindings(JSON.stringify({ summary: '', findings }))?.findings).toHaveLength(
      MAX_REVIEW_FINDINGS,
    );
  });

  it('gives up on text that holds no review object', () => {
    expect(parseReviewFindings('Looks good to me!')).toBeNull();
    expect(parseReviewFindings('```json\n{not json}\n```')).toBeNull();
    expect(parseReviewFindings('{"summary":"x"}')).toBeNull();
  });
});

describe('commentableLines', () => {
  it('collects the new-side lines of every hunk, per file', () => {
    const lines = commentableLines(DIFF);
    expect([...(lines.get('src/app.ts') ?? [])].sort((a, b) => a - b)).toEqual([
      1, 2, 3, 4, 5, 21, 22, 23,
    ]);
    expect([...(lines.get('new/name.ts') ?? [])]).toEqual([3]);
    expect([...(lines.get('fresh.ts') ?? [])]).toEqual([1, 2]);
    expect(lines.has('gone.ts')).toBe(false);
    expect(lines.has('old/name.ts')).toBe(false);
  });

  it('reads CRLF diffs', () => {
    const lines = commentableLines(DIFF.replace(/\n/g, '\r\n'));
    expect(lines.get('fresh.ts')?.has(2)).toBe(true);
  });
});

describe('planPullRequestReview', () => {
  it('puts findings on diff lines inline and the rest in the summary', () => {
    const plan = planPullRequestReview({
      summary: 'Two things to fix.',
      findings: [
        finding({ id: 'f1' }),
        finding({ id: 'f2', path: 'src/app.ts', line: 90, severity: 'minor', title: 'Far away' }),
        finding({ id: 'f3', path: 'docs/x.md', line: null, severity: 'nit', title: 'Docs' }),
      ],
      diff: DIFF,
    });
    expect(plan.comments).toEqual([
      {
        path: 'src/app.ts',
        line: 2,
        side: 'RIGHT',
        body: '**Major: Wrong constant**\n\na should stay 1.',
      },
    ]);
    expect(plan.body).toContain('Two things to fix.');
    expect(plan.body).toContain('Also noticed');
    expect(plan.body).toContain('`src/app.ts:90`');
    expect(plan.body).toContain('**Minor: Far away**');
    expect(plan.body).toContain('`docs/x.md`');
    expect(plan.body).not.toContain('Wrong constant');
  });

  it('keeps the summary alone when every finding is inline', () => {
    const plan = planPullRequestReview({
      summary: 'Fine.',
      findings: [finding({})],
      diff: DIFF,
    });
    expect(plan.body).toBe('Fine.');
  });

  it('can decide what goes inline from a flag instead of the diff', () => {
    const plan = planPullRequestReview({
      summary: 'S',
      findings: [finding({ id: 'a' }), finding({ id: 'b', line: 90, title: 'Other' })],
      canComment: (item) => item.id === 'b',
    });
    expect(plan.comments.map((comment) => comment.line)).toEqual([90]);
    expect(plan.body).toContain('Wrong constant');
  });

  it('can fold every finding into the body', () => {
    const plan = planPullRequestReview({
      summary: '',
      findings: [finding({})],
      diff: DIFF,
      inline: false,
    });
    expect(plan.comments).toEqual([]);
    expect(plan.body).toContain('`src/app.ts:2`');
  });
});

describe('a review asked for on GitLab', () => {
  it('names the merge request and the project without its server', () => {
    const text = buildRequestedReviewInstructions(
      {
        number: 7,
        title: 'Login',
        author: 'lin',
        repo: 'gitlab:git.corp.example/team/sub/app',
        head: 'feat/login',
        base: 'main',
      },
      'gitlab',
    );
    expect(text).toContain('Review merge request !7 "Login" by @lin in team/sub/app');
    expect(text).not.toMatch(/pull request/i);
  });
});
