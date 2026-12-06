import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BlackFridayCountdown } from './black-friday-countdown';

afterEach(() => {
  vi.useRealTimers();
});

it('reaches launch at midnight in Lagos', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-26T22:59:59Z'));
  render(<BlackFridayCountdown />);

  expect(screen.getByRole('timer')).toHaveTextContent('01Seconds');
  act(() => {
    vi.advanceTimersByTime(1_000);
  });
  expect(screen.getByRole('timer')).toHaveTextContent(
    'Festive deals are live.'
  );
  expect(vi.getTimerCount()).toBe(0);
});
