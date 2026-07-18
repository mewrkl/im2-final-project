import { render, screen, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { EnumsProvider, useEnums } from './EnumsContext.jsx';
import { ToastProvider } from './ToastContext.jsx';
import { useAuth } from './AuthContext.jsx';
import { getEnums } from '../api/enums.js';

vi.mock('./AuthContext.jsx', () => ({
  useAuth: vi.fn(),
}));

vi.mock('../api/enums.js', () => ({
  getEnums: vi.fn(),
}));

function Probe() {
  const enums = useEnums();
  return <div data-testid="probe">{enums ? 'loaded' : 'null'}</div>;
}

function renderProbe() {
  return render(
    <ToastProvider>
      <EnumsProvider>
        <Probe />
      </EnumsProvider>
    </ToastProvider>,
  );
}

describe('EnumsContext retry-with-backoff', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useAuth.mockReturnValue({ user: { staff_id: 1, username: 'user' } });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('shows null while loading/failing, then resolves once the retry succeeds', async () => {
    getEnums.mockRejectedValueOnce(new Error('network down')).mockResolvedValueOnce({ roles: ['Staff'] });

    renderProbe();

    // Let the initial (failing) fetch settle.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId('probe')).toHaveTextContent('null');
    expect(getEnums).toHaveBeenCalledTimes(1);

    // First backoff step is 1s.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });

    expect(getEnums).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('probe')).toHaveTextContent('loaded');
  });

  it('shows exactly one error toast for a multi-failure streak', async () => {
    getEnums
      .mockRejectedValueOnce(new Error('a'))
      .mockRejectedValueOnce(new Error('b'))
      .mockResolvedValueOnce({ roles: ['Staff'] });

    renderProbe();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getAllByRole('alert')).toHaveLength(1);

    // Second attempt (after the 1s backoff) fails again — no second toast.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByTestId('probe')).toHaveTextContent('null');

    // Third attempt (after the 2s backoff) succeeds.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(screen.getByTestId('probe')).toHaveTextContent('loaded');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('cancels the pending retry on logout', async () => {
    getEnums.mockRejectedValue(new Error('down'));

    const { rerender } = renderProbe();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(getEnums).toHaveBeenCalledTimes(1);

    useAuth.mockReturnValue({ user: null });
    rerender(
      <ToastProvider>
        <EnumsProvider>
          <Probe />
        </EnumsProvider>
      </ToastProvider>,
    );

    // Well past the 1s/2s/4s/8s backoff steps — no further calls should fire.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20000);
    });
    expect(getEnums).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('probe')).toHaveTextContent('null');
  });
});
