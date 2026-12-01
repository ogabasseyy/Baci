import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ProductShowcase } from '@/components/landing/product-showcase';

describe('ProductShowcase', () => {
  it('renders Price Negotiation preview by default with ARIA tab-panel wiring and keeps all panels in the DOM', () => {
    render(<ProductShowcase />);

    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(3);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[0]).toHaveAttribute('tabindex', '0');
    expect(tabs[0]).toHaveAttribute(
      'aria-controls',
      'showcase-panel-negotiation'
    );
    expect(tabs[1]).toHaveAttribute('tabindex', '-1');

    const panel = screen.getByRole('tabpanel');
    expect(panel).toHaveAttribute('id', 'showcase-panel-negotiation');
    expect(panel).toHaveAttribute(
      'aria-labelledby',
      'showcase-tab-negotiation'
    );

    for (const [index, tab] of tabs.entries()) {
      const panelId = tab.getAttribute('aria-controls');
      const controlled = panelId ? document.getElementById(panelId) : null;
      expect(controlled).not.toBeNull();
      if (index === 0) {
        expect(controlled).not.toHaveAttribute('hidden');
      } else {
        expect(controlled).toHaveAttribute('hidden');
      }
    }

    expect(
      screen.getByText(/Within your 2% margin floor/i)
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Offer ₦110,000/i }));
    expect(
      screen.getByText(/margin-safe counter-offer of ₦117,600/i)
    ).toBeInTheDocument();
  });

  it('switches to Discounts & Loyalty tab and recalculates total', () => {
    render(<ProductShowcase />);

    fireEvent.click(screen.getByRole('tab', { name: /Discounts & Loyalty/i }));
    expect(screen.getByText('₦108,000')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /VIP5000/i }));
    expect(screen.getByText('₦115,000')).toBeInTheDocument();
  });

  it('switches to Mobile Admin tab and toggles offer approval', () => {
    render(<ProductShowcase />);

    fireEvent.click(screen.getByRole('tab', { name: /Mobile Admin/i }));
    const approveBtn = screen.getByRole('button', { name: /Accept Offer/i });
    fireEvent.click(approveBtn);

    expect(
      screen.getByRole('button', { name: /Approved/i })
    ).toBeInTheDocument();
  });

  it('supports ArrowRight, ArrowLeft, End, and Home keyboard navigation', () => {
    render(<ProductShowcase />);

    const tabs = screen.getAllByRole('tab');
    tabs[0].focus();

    fireEvent.keyDown(tabs[0], { key: 'ArrowRight' });
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[1]).toHaveAttribute('tabindex', '0');

    fireEvent.keyDown(tabs[1], { key: 'End' });
    expect(tabs[2]).toHaveAttribute('aria-selected', 'true');

    fireEvent.keyDown(tabs[2], { key: 'Home' });
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');

    fireEvent.keyDown(tabs[0], { key: 'ArrowLeft' });
    expect(tabs[2]).toHaveAttribute('aria-selected', 'true');
  });
});
