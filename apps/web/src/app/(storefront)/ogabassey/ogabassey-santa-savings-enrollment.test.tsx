import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OgabasseySantaSavingsEnrollment } from './ogabassey-santa-savings-enrollment';

describe('Ogabassey Santa Savings enrollment', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    {
      event: 'focus',
      initialPhase: 'upcoming',
      milestone: '2026-12-06T23:00:00Z',
      initialMessage: /enrollment opens at midnight/i,
      refreshedMessage: /pick a device and save towards it/i,
    },
    {
      event: 'visibilitychange',
      initialPhase: 'open',
      milestone: '2026-12-25T23:00:00Z',
      initialMessage: /pick a device and save towards it/i,
      refreshedMessage: /the challenge has ended/i,
    },
  ] as const)('refreshes the phase on $event when the timer has been paused', ({
    event,
    initialPhase,
    milestone,
    initialMessage,
    refreshedMessage,
  }) => {
    vi.useFakeTimers();
    const transition = new Date(milestone);
    vi.setSystemTime(new Date(transition.getTime() - 1_000));
    render(
      <OgabasseySantaSavingsEnrollment
        initialPhase={initialPhase}
        heroTitle={<h1>Santa Savings Challenge</h1>}
        heroArt={null}
        joinSteps={<p>Open Wallet in the app.</p>}
      >
        <a href="ogabassey://wallet/savings/santa">Open Wallet</a>
      </OgabasseySantaSavingsEnrollment>
    );

    vi.setSystemTime(transition);
    expect(screen.getByText(initialMessage)).toBeVisible();
    fireEvent(event === 'focus' ? window : document, new Event(event));

    expect(screen.getByText(refreshedMessage)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Open Wallet' })).toBeVisible();
  });
});
