import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MobileAdminPreviewPanel } from '@/components/landing/mobile-admin-preview-panel';

describe('MobileAdminPreviewPanel', () => {
  it('renders pending offer action and invokes onToggleApprove on click', () => {
    const onToggleApprove = vi.fn();
    render(
      <MobileAdminPreviewPanel
        hidden={false}
        negotiationApproved={false}
        onToggleApprove={onToggleApprove}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Accept Offer/i }));
    expect(onToggleApprove).toHaveBeenCalledTimes(1);
  });

  it('renders approved state and respects hidden attribute', () => {
    const { container } = render(
      <MobileAdminPreviewPanel
        hidden
        negotiationApproved
        onToggleApprove={vi.fn()}
      />
    );

    expect(
      screen.getByRole('button', { name: /Approved/i, hidden: true })
    ).toBeInTheDocument();
    expect(
      container.querySelector('#showcase-panel-mobile-admin')
    ).toHaveAttribute('hidden');
  });
});
