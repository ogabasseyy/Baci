import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import RepairBookingLcpLayout from './layout';

describe('RepairBookingLcpLayout', () => {
  it('injects the repair booking LCP style slice alongside route content', () => {
    render(
      <RepairBookingLcpLayout>
        <main>Repair booking</main>
      </RepairBookingLcpLayout>
    );

    expect(screen.getByRole('main')).toHaveTextContent('Repair booking');
    const style = document.querySelector(
      'style[href="storefront-repair-booking-lcp"], style[data-href~="storefront-repair-booking-lcp"]'
    );
    expect(style?.textContent).toContain('[data-cwv-lcp-copy="repair"]');
    expect(style?.textContent).toContain('[data-repair-booking-lcp-fold]');
  });
});
