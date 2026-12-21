import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { OtpCodeRow } from './OtpCodeRow';
import { createVaultApiMock, installDomShims, installVaultApi } from './testing/mockVaultApi';

const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const START = 1_766_300_012_000;

function show(entryId = 'e1', version = 1) {
  return render(
    <TooltipProvider>
      <OtpCodeRow entryId={entryId} version={version} />
    </TooltipProvider>,
  );
}

let mock: ReturnType<typeof createVaultApiMock>;

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  });
  vi.setSystemTime(START);
  installDomShims();
  mock = createVaultApiMock();
  installVaultApi(mock);
  toast.mockClear();
  toast.success.mockClear();
  toast.error.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

async function settle(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

describe('OtpCodeRow', () => {
  it('shows the code in two groups, read out digit by digit, with the time left', async () => {
    show();
    await settle();
    const code = screen.getByLabelText('Code 2 8 7 0 8 2');
    expect(code.textContent).toBe('287 082');
    expect(screen.getByRole('timer', { name: '18 seconds left' })).toBeTruthy();
    expect(screen.queryByText(/Next/)).toBeNull();
  });

  it('shows the next code in the last five seconds and turns the ring red', async () => {
    show();
    await settle();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(13_500);
    });
    expect(screen.getByText('Next 359 152')).toBeTruthy();
    const ring = screen.getByRole('timer', { name: '5 seconds left' });
    expect(ring.getAttribute('data-urgency')).toBe('critical');
  });

  it('asks main again when the code runs out', async () => {
    show();
    await settle();
    expect(mock.api.otpCode).toHaveBeenCalledTimes(1);
    mock.api.otpCode.mockResolvedValueOnce({
      ok: true,
      kind: 'totp',
      code: '359152',
      next: '969429',
      digits: 6,
      period: 30,
      validUntil: START + 48_000,
    } as never);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(18_100);
    });
    expect(mock.api.otpCode).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText('Code 3 5 9 1 5 2')).toBeTruthy();
  });

  it('asks again when the entry changes', async () => {
    const view = show('e1', 1);
    await settle();
    view.rerender(
      <TooltipProvider>
        <OtpCodeRow entryId="e1" version={2} />
      </TooltipProvider>,
    );
    await settle();
    expect(mock.api.otpCode).toHaveBeenCalledTimes(2);
  });

  it('copies the code through main, and says when the clipboard clears', async () => {
    show();
    await settle();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mock.api.copyOtpCode).toHaveBeenCalledWith('e1');
    expect(toast).toHaveBeenCalledWith(
      'Code copied',
      expect.objectContaining({ description: 'Clears from the clipboard in 30s' }),
    );
  });

  it('gives a counter-based code a Next code button instead of a ring', async () => {
    mock.api.otpCode.mockResolvedValue({
      ok: true,
      kind: 'hotp',
      code: '755224',
      next: '287082',
      digits: 6,
      period: 30,
      validUntil: null,
    } as never);
    mock.api.otpNext.mockResolvedValue({
      ok: true,
      kind: 'hotp',
      code: '287082',
      next: '359152',
      digits: 6,
      period: 30,
      validUntil: null,
    } as never);
    show();
    await settle();
    expect(screen.queryByRole('timer')).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Next code' }));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mock.api.otpNext).toHaveBeenCalledWith('e1');
    expect(screen.getByLabelText('Code 2 8 7 0 8 2')).toBeTruthy();
  });

  it('says what is wrong with a damaged key', async () => {
    mock.api.otpCode.mockResolvedValue({
      ok: false,
      message: 'The key is too short to be safe.',
    } as never);
    show();
    await settle();
    expect(screen.getByText('The key is too short to be safe.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Copy code' })).toBeNull();
  });
});
