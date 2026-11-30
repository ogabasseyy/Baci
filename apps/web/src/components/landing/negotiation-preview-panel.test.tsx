import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { NegotiationPreviewPanel } from '@/components/landing/negotiation-preview-panel';

describe('NegotiationPreviewPanel', () => {
  it('shows auto-accept copy when offer meets the 2% margin floor', () => {
    const onSelectOffer = vi.fn();
    render(
      <NegotiationPreviewPanel
        hidden={false}
        offerAmount={118_000}
        onSelectOffer={onSelectOffer}
      />
    );

    expect(
      screen.getByText(/Within your 2% margin floor/i)
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Offer ₦110,000/i }));
    expect(onSelectOffer).toHaveBeenCalledWith(110_000);
  });

  it('shows counter-offer copy when offer is below the margin floor and supports hidden state', () => {
    const { container } = render(
      <NegotiationPreviewPanel
        hidden
        offerAmount={110_000}
        onSelectOffer={vi.fn()}
      />
    );

    expect(
      screen.getByText(/margin-safe counter-offer of ₦117,600/i)
    ).toBeInTheDocument();
    expect(
      container.querySelector('#showcase-panel-negotiation')
    ).toHaveAttribute('hidden');
  });
});
