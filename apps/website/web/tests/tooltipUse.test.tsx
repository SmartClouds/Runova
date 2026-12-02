// @vitest-environment jsdom
import './setup/dom';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { UptimeBars } from '../src/components/account/monitoring/charts';
import { ActivityList } from '../src/components/account/Panel';
import SignOutLink from '../src/components/account/SignOutLink';
import { dateTime } from '../src/components/account/ui';
import { setUpDataTooltips } from '../src/components/ui/data-tooltip';
import type { DayBar } from '../src/lib/account/monitoring';

// jsdom never positions the bubble, so it stays hidden and is found with `hidden: true`.
const tooltip = () => screen.findByRole('tooltip', { hidden: true });

describe('the island tooltips', () => {
  it('names the icon-only sign out button', async () => {
    render(<SignOutLink />);
    const button = screen.getByRole('button', { name: 'Sign out' });
    expect(button).not.toHaveAttribute('title');

    await userEvent.hover(button);

    expect(await tooltip()).toHaveTextContent('Sign out');
  });

  it('gives the full date of an activity entry', async () => {
    const at = '2026-11-06T09:30:00Z';
    render(
      <ActivityList
        items={[
          { id: 1, action: 'sign-in', at, teamId: null, ip: null, device: null, details: null },
        ]}
      />,
    );
    const time = document.querySelector('time') as HTMLElement;
    expect(time).not.toHaveAttribute('title');

    await userEvent.hover(time);

    expect(await tooltip()).toHaveTextContent(dateTime(at));
  });

  it('says what a day of the uptime strip was, and passes a click on it on', async () => {
    const counts = { checks: 100, warnings: 0 };
    const bars: DayBar[] = [
      { ...counts, start: 1, failures: 0, tone: 'success', label: 'Nov 6: 100% up' },
      { ...counts, start: 2, failures: 8, tone: 'danger', label: 'Nov 7: 92% up' },
    ];
    const onClick = vi.fn();
    render(<UptimeBars bars={bars} label="Uptime of API" onClick={onClick} />);
    const day = screen.getByRole('listitem', { name: 'Nov 7: 92% up' });
    expect(day).not.toHaveAttribute('title');

    await userEvent.hover(day);
    expect(await tooltip()).toHaveTextContent('Nov 7: 92% up');

    await userEvent.click(day);
    expect(onClick).toHaveBeenCalledOnce();
    // The strip is above the card's stretched button, or the bars would never be hovered.
    expect(screen.getByRole('list', { name: 'Uptime of API' })).toHaveClass('relative', 'z-[1]');
  });
});

describe('data-tooltip', () => {
  it('is put away by Escape or a press, until the pointer or the focus comes again', async () => {
    document.body.innerHTML = '<span data-tooltip="Runova on GitHub"><a href="#x">x</a></span>';
    setUpDataTooltips(document.body);
    const host = document.querySelector('span') as HTMLElement;
    const link = document.querySelector('a') as HTMLElement;
    const user = userEvent.setup();

    await user.hover(link);
    await user.keyboard('{Escape}');
    expect(host).toHaveAttribute('data-dismissed');

    await user.unhover(link);
    await user.hover(link);
    expect(host).not.toHaveAttribute('data-dismissed');

    await user.click(link);
    expect(host).toHaveAttribute('data-dismissed');

    await user.tab();
    expect(host).not.toHaveAttribute('data-dismissed');
    document.body.innerHTML = '';
  });
});
