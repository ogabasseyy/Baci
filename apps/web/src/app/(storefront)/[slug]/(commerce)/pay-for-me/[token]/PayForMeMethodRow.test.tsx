import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MethodRow, ScheduleTile } from './PayForMeMethodRow';

describe('PayForMeMethodRow', () => {
  it('renders ScheduleTile radio and calls onSelect on change', () => {
    const onSelect = vi.fn();
    render(
      <ScheduleTile
        selected={false}
        onSelect={onSelect}
        title="Pay in Full"
        subtitle="Pay now"
        icon={<span>icon</span>}
      />
    );
    fireEvent.click(screen.getByRole('radio', { name: /Pay in Full/i }));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('renders MethodRow button with badge and calls onSelect', () => {
    const onSelect = vi.fn();
    render(
      <MethodRow
        selected={true}
        onSelect={onSelect}
        title="Pay with Card"
        subtitle="Paystack"
        badge="Popular"
        icon={<span>icon</span>}
      />
    );
    const btn = screen.getByRole('button', { name: /Pay with Card/i });
    expect(btn).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(btn);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});
