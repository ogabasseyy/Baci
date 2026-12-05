import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OgabasseyHolidayHomeBanners } from './ogabassey-holiday-home-banners';

vi.mock('next/link', () => ({
  default: ({ children, href }: ComponentProps<'a'>) => (
    <a href={href}>{children}</a>
  ),
}));

describe('Ogabassey holiday home banners', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows different home destinations for the two campaigns', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-05T09:00:00Z'));

    render(<OgabasseyHolidayHomeBanners pathPrefix="/ogabassey" />);

    expect(
      screen.getByRole('link', { name: /about the campaign/i })
    ).toHaveAttribute('href', '/ogabassey/black-friday#wishes');
    expect(
      screen.getByRole('link', { name: /explore the challenge/i })
    ).toHaveAttribute('href', '/ogabassey/santa-savings');
    expect(
      screen.getByText('Santa starts taking wishes on December 25.')
    ).toBeVisible();
  });

  it('updates at Lagos midnight and retires the savings banner when December 25 ends', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-24T22:59:59Z'));

    render(<OgabasseyHolidayHomeBanners pathPrefix="" />);

    expect(
      screen.queryByRole('link', { name: /send your wish to santa/i })
    ).not.toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(
      screen.getByRole('link', { name: /send your wish to santa/i })
    ).toHaveAttribute('href', '/black-friday#wishes');
    expect(
      screen.getByRole('link', { name: /explore the challenge/i })
    ).toHaveAttribute('href', '/santa-savings');
    expect(
      screen.getByText(/from December 7 through 25, Lagos time/i)
    ).toBeVisible();
    act(() => {
      vi.setSystemTime(new Date('2026-12-25T23:00:00Z'));
      fireEvent.focus(window);
    });
    expect(
      screen.queryByRole('link', { name: /explore the challenge/i })
    ).not.toBeInTheDocument();
  });
});
