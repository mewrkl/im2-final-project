import { render, screen, fireEvent, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ToastProvider, useToast } from './ToastContext.jsx';

function Trigger() {
  const { showToast } = useToast();
  return (
    <>
      <button type="button" onClick={() => showToast('Saved successfully.')}>
        fire success
      </button>
      <button type="button" onClick={() => showToast('Something failed.', { variant: 'error' })}>
        fire error
      </button>
    </>
  );
}

function renderTrigger() {
  return render(
    <ToastProvider>
      <Trigger />
    </ToastProvider>,
  );
}

describe('ToastContext', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows a success toast as role=status and auto-dismisses after ~4s', () => {
    renderTrigger();

    fireEvent.click(screen.getByRole('button', { name: 'fire success' }));
    expect(screen.getByRole('status')).toHaveTextContent('Saved successfully.');

    act(() => {
      vi.advanceTimersByTime(3999);
    });
    expect(screen.getByRole('status')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('shows an error toast as role=alert and auto-dismisses after ~6s, later than success', () => {
    renderTrigger();

    fireEvent.click(screen.getByRole('button', { name: 'fire error' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Something failed.');

    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(screen.getByRole('alert')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('supports manual dismissal before the timer fires', () => {
    renderTrigger();

    fireEvent.click(screen.getByRole('button', { name: 'fire success' }));
    expect(screen.getByRole('status')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
