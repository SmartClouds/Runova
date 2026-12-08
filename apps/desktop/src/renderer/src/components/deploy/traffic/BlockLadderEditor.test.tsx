import { FOR_GOOD } from '@shared/deploy/blockLadder';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import {
  BlockLadderEditor,
  draftLookback,
  draftSteps,
  type LadderDraft,
  ladderDraft,
} from './BlockLadderEditor';

function Harness({
  steps = [60, 1440, 10080],
  lookback = 30,
  disabled = false,
  onDraft,
}: {
  steps?: number[];
  lookback?: number;
  disabled?: boolean;
  onDraft?: (draft: LadderDraft) => void;
}) {
  const [draft, setDraft] = useState(() => ladderDraft(steps, lookback));
  return (
    <BlockLadderEditor
      draft={draft}
      disabled={disabled}
      onChange={(next) => {
        setDraft(next);
        onDraft?.(next);
      }}
    />
  );
}

const live = () => screen.getByRole('status');
const rows = () => screen.getAllByRole('group', { name: /^Step \d+$/ });

describe('ladderDraft', () => {
  it('shows each step in the largest unit it fills, and reads back the same minutes', () => {
    const draft = ladderDraft([45, 120, 1440, 10080, FOR_GOOD], 14);
    expect(draft.rows.map((row) => [row.amount, row.unit])).toEqual([
      ['45', 'minutes'],
      ['2', 'hours'],
      ['1', 'days'],
      ['7', 'days'],
      ['', 'forGood'],
    ]);
    expect(draftSteps(draft)).toEqual([45, 120, 1440, 10080, FOR_GOOD]);
    expect(draftLookback(draft)).toBe(14);
  });

  it('turns an empty or zero length into a step the checks refuse, not into for good', () => {
    const draft = ladderDraft([60], 30);
    const [row] = draft.rows;
    expect(draftSteps({ ...draft, rows: [{ ...row, amount: '' }] })[0]).toBeNaN();
    expect(draftSteps({ ...draft, rows: [{ ...row, amount: '0' }] })[0]).toBe(-1);
  });
});

describe('BlockLadderEditor', () => {
  it('lists the steps and says in words what they do', () => {
    render(<Harness />);

    expect(rows()).toHaveLength(3);
    expect(screen.getByRole('textbox', { name: 'Step 1 length' })).toHaveValue('1');
    expect(screen.getByRole('combobox', { name: 'Step 3 unit' })).toHaveTextContent('days');
    expect(live()).toHaveTextContent('A first offence is blocked for 1 hour.');
    expect(live()).toHaveTextContent(
      'A third offence within 30 days, and every one after it, is blocked for 7 days.',
    );
  });

  it('adds a step after the last, longer than it, and the sentence follows', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: 'Add a step' }));

    expect(rows()).toHaveLength(4);
    expect(screen.getByRole('textbox', { name: 'Step 4 length' })).toHaveValue('14');
    expect(live()).toHaveTextContent(
      'A fourth offence within 30 days, and every one after it, is blocked for 14 days.',
    );
  });

  it('adds a step before a for good last step', async () => {
    const user = userEvent.setup();
    let latest: LadderDraft | undefined;
    render(<Harness steps={[60, FOR_GOOD]} onDraft={(draft) => (latest = draft)} />);

    await user.click(screen.getByRole('button', { name: 'Add a step' }));

    expect(draftSteps(latest!)).toEqual([60, 120, FOR_GOOD]);
  });

  it('stops adding at ten steps', async () => {
    render(<Harness steps={Array.from({ length: 10 }, (_, i) => (i + 1) * 60)} />);

    expect(screen.getByRole('button', { name: 'Add a step' })).toBeDisabled();
  });

  it('removes a step, but never the only one', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: 'Remove step 2' }));
    expect(rows()).toHaveLength(2);
    expect(live()).toHaveTextContent(
      'A second offence within 30 days, and every one after it, is blocked for 7 days.',
    );

    await user.click(screen.getByRole('button', { name: 'Remove step 2' }));
    expect(screen.getByRole('button', { name: 'Remove step 1' })).toBeDisabled();
    expect(live()).toHaveTextContent('Every offence is blocked for 1 hour.');
  });

  it('moves a step up and down, and says when the order no longer climbs', async () => {
    const user = userEvent.setup();
    let latest: LadderDraft | undefined;
    render(<Harness onDraft={(draft) => (latest = draft)} />);

    expect(screen.getByRole('button', { name: 'Move step 1 up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move step 3 down' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Move step 3 up' }));
    expect(draftSteps(latest!)).toEqual([60, 10080, 1440]);
    expect(live()).toHaveTextContent('Each step must be at least as long as the one before.');

    await user.click(screen.getByRole('button', { name: 'Move step 1 down' }));
    expect(draftSteps(latest!)).toEqual([10080, 60, 1440]);
  });

  it('changes a length and its unit, and offers for good only on the last step', async () => {
    const user = userEvent.setup();
    let latest: LadderDraft | undefined;
    render(<Harness onDraft={(draft) => (latest = draft)} />);

    const length = screen.getByRole('textbox', { name: 'Step 2 length' });
    await user.clear(length);
    await user.type(length, '3');
    expect(draftSteps(latest!)).toEqual([60, 3 * 1440, 10080]);

    await user.click(screen.getByRole('combobox', { name: 'Step 2 unit' }));
    expect(screen.queryByRole('option', { name: 'for good' })).toBeNull();
    await user.click(screen.getByRole('option', { name: 'hours' }));
    expect(draftSteps(latest!)).toEqual([60, 180, 10080]);

    await user.click(screen.getByRole('combobox', { name: 'Step 3 unit' }));
    await user.click(screen.getByRole('option', { name: 'for good' }));
    expect(draftSteps(latest!)).toEqual([60, 180, FOR_GOOD]);
    expect(screen.queryByRole('textbox', { name: 'Step 3 length' })).toBeNull();
    expect(live()).toHaveTextContent('and every one after it, is blocked for good.');
  });

  it('counts earlier blocks over the days given', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    const days = screen.getByRole('textbox', { name: 'Count earlier blocks over (days)' });
    await user.clear(days);
    await user.type(days, '7');
    expect(live()).toHaveTextContent('A second offence within 7 days is blocked for 1 day.');

    await user.clear(days);
    expect(live()).toHaveTextContent('Count earlier blocks over 1 to 365 days.');
  });

  it('says SSH blocks stop at 30 days when a step is longer', async () => {
    render(<Harness steps={[60, FOR_GOOD]} />);

    expect(screen.getByText(/SSH blocks last at most 30 days/)).toBeInTheDocument();
  });

  it('only shows the ladder when it cannot be changed', () => {
    render(<Harness disabled />);

    for (const row of rows()) {
      for (const control of within(row).queryAllByRole('button')) expect(control).toBeDisabled();
      expect(within(row).getByRole('textbox')).toBeDisabled();
    }
    expect(screen.getByRole('button', { name: 'Add a step' })).toBeDisabled();
  });
});
