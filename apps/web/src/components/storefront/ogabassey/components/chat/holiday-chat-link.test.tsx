import { render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { HolidayChatLink } from './holiday-chat-link';

vi.mock('next/link', () => ({
  default: ({
    prefetch,
    ...props
  }: ComponentProps<'a'> & { prefetch?: boolean }) => (
    <a {...props} data-prefetch={prefetch} />
  ),
}));

describe('HolidayChatLink', () => {
  it('links visitors to campaign information while wishes are closed', () => {
    render(<HolidayChatLink href="/black-friday#wishes" />);

    const link = screen.getByRole('link', { name: 'About the campaign' });
    expect(link).toHaveAttribute('href', '/black-friday#wishes');
    expect(link).toHaveAttribute('data-prefetch', 'false');
  });

  it('links customers to the wish entry when wishes open', () => {
    render(<HolidayChatLink href="/ogabassey/black-friday#wishes" wishesOpen />);

    expect(
      screen.getByRole('link', { name: 'Send your wish to Santa' })
    ).toHaveAttribute('href', '/ogabassey/black-friday#wishes');
  });
});
