import { fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { type ReviewDraft, useReviewRequestsStore } from '@/stores/reviewRequestsStore';
import { renderWithProviders } from '../../../../../../../test/renderer/renderWithProviders';
import { finding } from '../testing/fixtures';
import { FindingsBoard } from './FindingsBoard';

/** Triage: the user reads each finding, marks the valid ones, edits or dismisses the rest. */

const KEY = 'acme/app#21';

const FINDINGS = [
  finding(),
  finding({
    id: 'f2',
    path: 'src/login.css',
    line: null,
    severity: 'nit',
    title: 'Unused class',
    body: 'Drop `.old`.',
    onDiff: false,
  }),
  finding({ id: 'f3', line: 80, severity: 'blocker', title: 'Token leak', body: 'Bad.' }),
];

function seed(overrides: Partial<ReviewDraft> = {}) {
  useReviewRequestsStore.setState({
    drafts: {
      [KEY]: {
        phase: 'ready',
        requestId: null,
        startedAt: Date.now(),
        commitId: 'abc1234',
        cliName: 'Claude Code',
        summary: 'Mostly good.',
        unstructured: false,
        findings: FINDINGS,
        decisions: { f1: 'pending', f2: 'pending', f3: 'pending' },
        event: 'COMMENT',
        ...overrides,
      },
    },
  });
}

function draft() {
  return useReviewRequestsStore.getState().drafts[KEY];
}

function card(title: string) {
  return screen.getByRole('article', { name: new RegExp(title) });
}

beforeEach(() => {
  seed();
});

describe('FindingsBoard', () => {
  it('shows every finding with its severity and place, blockers first', () => {
    renderWithProviders(<FindingsBoard reviewId={KEY} />);
    const titles = screen.getAllByRole('article').map((item) => item.getAttribute('aria-label'));
    expect(titles[0]).toMatch(/Token leak/);
    const leak = card('Password is logged');
    expect(within(leak).getByText('Major')).toBeInTheDocument();
    expect(within(leak).getByText('src/login.ts:12')).toBeInTheDocument();
    expect(within(leak).getByText('Inline')).toBeInTheDocument();
    const css = card('Unused class');
    expect(within(css).getByText('src/login.css')).toBeInTheDocument();
    expect(within(css).getByText('In summary')).toBeInTheDocument();
    expect(within(css).getByText('.old', { selector: 'code' })).toBeInTheDocument();
  });

  it('marks findings valid or dismissed, and back', async () => {
    const { user } = renderWithProviders(<FindingsBoard reviewId={KEY} />);
    const leak = card('Password is logged');
    await user.click(within(leak).getByRole('button', { name: 'Valid' }));
    expect(draft().decisions.f1).toBe('valid');
    expect(within(leak).getByRole('button', { name: 'Valid' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await user.click(within(leak).getByRole('button', { name: 'Valid' }));
    expect(draft().decisions.f1).toBe('pending');
    await user.click(within(card('Unused class')).getByRole('button', { name: 'Dismiss' }));
    expect(draft().decisions.f2).toBe('dismissed');
    expect(screen.getByText(/1 dismissed/)).toBeInTheDocument();
  });

  it('marks everything valid at once', async () => {
    const { user } = renderWithProviders(<FindingsBoard reviewId={KEY} />);
    await user.click(screen.getByRole('button', { name: 'Mark all valid' }));
    expect(Object.values(draft().decisions)).toEqual(['valid', 'valid', 'valid']);
  });

  it('edits a finding before it is posted', async () => {
    const { user } = renderWithProviders(<FindingsBoard reviewId={KEY} />);
    const leak = card('Password is logged');
    await user.click(within(leak).getByRole('button', { name: 'Edit' }));
    const body = within(leak).getByRole('textbox', { name: 'Comment' });
    await user.clear(body);
    await user.type(body, 'Remove the console.log on this line.');
    await user.click(within(leak).getByRole('button', { name: 'Done' }));
    expect(draft().findings.find((item) => item.id === 'f1')?.body).toBe(
      'Remove the console.log on this line.',
    );
    expect(within(leak).getByText('Remove the console.log on this line.')).toBeInTheDocument();
  });

  it('triages from the keyboard', () => {
    renderWithProviders(<FindingsBoard reviewId={KEY} />);
    const first = card('Token leak');
    first.focus();
    fireEvent.keyDown(first, { key: 'a' });
    expect(draft().decisions.f3).toBe('valid');
    fireEvent.keyDown(first, { key: 'j' });
    const second = card('Password is logged');
    expect(second).toHaveFocus();
    fireEvent.keyDown(second, { key: 'd' });
    expect(draft().decisions.f1).toBe('dismissed');
    fireEvent.keyDown(second, { key: 'k' });
    expect(first).toHaveFocus();
  });

  it('filters by severity', async () => {
    const { user } = renderWithProviders(<FindingsBoard reviewId={KEY} />);
    await user.click(screen.getByRole('button', { name: /Nit\s*1/ }));
    expect(screen.getAllByRole('article')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: /All\s*3/ }));
    expect(screen.getAllByRole('article')).toHaveLength(3);
  });

  it('edits the summary', async () => {
    const { user } = renderWithProviders(<FindingsBoard reviewId={KEY} />);
    const summary = screen.getByRole('textbox', { name: 'Review summary' });
    await user.type(summary, ' Thanks!');
    expect(draft().summary).toBe('Mostly good. Thanks!');
  });

  it('says when the CLI found nothing', () => {
    seed({ findings: [], decisions: {}, summary: 'All good.' });
    renderWithProviders(<FindingsBoard reviewId={KEY} />);
    expect(screen.getByText('No findings')).toBeInTheDocument();
  });

  it('explains a prose answer', () => {
    seed({ findings: [], decisions: {}, unstructured: true, summary: 'It is fine.' });
    renderWithProviders(<FindingsBoard reviewId={KEY} />);
    expect(screen.getByText(/answered in prose/)).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Review summary' })).toHaveValue('It is fine.');
  });
});
