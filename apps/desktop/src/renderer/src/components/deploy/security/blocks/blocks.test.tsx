import type { BlockHistoryInfo } from '@shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { OffenceChip } from './OffenceChip';
import { type UnblockChoice, type UnblockQuestion, useUnblockChoice } from './UnblockDialog';

/** The repeat-offence chip and the unblock choice both block lists share (T034). */

const NOW = Date.UTC(2026, 11, 8, 12);
const HOUR = 3_600_000;

const EARLIER: BlockHistoryInfo[] = [
  {
    offence: 2,
    reason: 'Injection on blog.example.com',
    kind: 'injection',
    startedAtUnixMs: NOW - 3 * 24 * HOUR,
    endedAtUnixMs: NOW - 2 * 24 * HOUR,
  },
  {
    offence: 1,
    reason: 'Scan on blog.example.com',
    kind: 'scan',
    startedAtUnixMs: NOW - 10 * 24 * HOUR,
    endedAtUnixMs: NOW - 10 * 24 * HOUR + 20 * 60_000,
  },
];

describe('OffenceChip', () => {
  it('shows nothing for a first offence or a block made by hand', () => {
    const { container, rerender } = render(<OffenceChip offence={1} earlier={[]} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<OffenceChip />);
    expect(container).toBeEmptyDOMElement();
  });

  it('says which time it is, and lists the earlier blocks that count', async () => {
    const user = userEvent.setup();
    const rowClick = vi.fn();
    render(
      <div onClick={rowClick}>
        <OffenceChip offence={3} earlier={EARLIER} now={NOW} />
      </div>,
    );

    await user.click(screen.getByRole('button', { name: '3rd time' }));

    expect(rowClick).not.toHaveBeenCalled();
    const panel = await screen.findByRole('dialog', { name: 'Earlier blocks that count' });
    const items = within(panel).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('2nd time');
    expect(items[0]).toHaveTextContent('Injection on blog.example.com');
    expect(items[0]).toHaveTextContent('3d ago');
    expect(items[0]).toHaveTextContent('Lasted 1 day');
    expect(items[1]).toHaveTextContent('1st time');
    expect(items[1]).toHaveTextContent('20 minutes');
    expect(panel).toHaveTextContent('Forgive it when you unblock it to start the count again.');
  });
});

function Asker({
  question,
  onAnswer,
}: {
  question: UnblockQuestion;
  onAnswer: (choice: UnblockChoice | null) => void;
}) {
  const choice = useUnblockChoice();
  return (
    <>
      <button type="button" onClick={() => void choice.ask(question).then(onAnswer)}>
        Ask
      </button>
      {choice.element}
    </>
  );
}

const QUESTION: UnblockQuestion = {
  title: 'Let 198.51.100.23 back in?',
  description: 'nginx answers it again on every site within a few seconds.',
  offence: 3,
  ladder: { steps: [60, 1440, 10080], lookbackDays: 30 },
};

describe('useUnblockChoice', () => {
  it('lets the address in and keeps its count unless told to forgive', async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    render(<Asker question={QUESTION} onAnswer={onAnswer} />);

    await user.click(screen.getByRole('button', { name: 'Ask' }));
    const dialog = await screen.findByRole('dialog', { name: 'Let 198.51.100.23 back in?' });
    expect(within(dialog).getByRole('radio', { name: /Just let them in now/ })).toBeChecked();
    expect(dialog).toHaveTextContent(
      'If it attacks again within 30 days, that is its 4th time and it is blocked for 7 days.',
    );
    expect(dialog).toHaveTextContent(
      'If it attacks again, that is its 1st time and it is blocked for 1 hour.',
    );

    await user.click(within(dialog).getByRole('button', { name: 'Unblock' }));
    expect(onAnswer).toHaveBeenCalledWith('letIn');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('forgives when that is picked', async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    render(<Asker question={QUESTION} onAnswer={onAnswer} />);

    await user.click(screen.getByRole('button', { name: 'Ask' }));
    await user.click(await screen.findByRole('radio', { name: /Forgive \(reset the count\)/ }));
    await user.click(screen.getByRole('button', { name: 'Unblock' }));

    expect(onAnswer).toHaveBeenCalledWith('forgive');
  });

  it('answers nothing when cancelled', async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    render(<Asker question={QUESTION} onAnswer={onAnswer} />);

    await user.click(screen.getByRole('button', { name: 'Ask' }));
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));

    expect(onAnswer).toHaveBeenCalledWith(null);
  });

  it('caps the SSH steps it names at 30 days', async () => {
    const user = userEvent.setup();
    render(
      <Asker
        question={{
          ...QUESTION,
          offence: 1,
          ladder: { steps: [60, 0], lookbackDays: 30 },
          ssh: true,
        }}
        onAnswer={vi.fn()}
      />,
    );

    await act(async () => user.click(screen.getByRole('button', { name: 'Ask' })));
    expect(await screen.findByRole('dialog')).toHaveTextContent(
      'that is its 2nd time and it is blocked for 30 days.',
    );
  });
});
