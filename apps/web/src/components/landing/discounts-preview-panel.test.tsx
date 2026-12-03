import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DiscountsPreviewPanel } from '@/components/landing/discounts-preview-panel';

describe('DiscountsPreviewPanel', () => {
  it('computes 10% discount for WELCOME10 and notifies on code selection', () => {
    const onSelectCode = vi.fn();
    render(
      <DiscountsPreviewPanel
        hidden={false}
        appliedCode="WELCOME10"
        onSelectCode={onSelectCode}
      />
    );

    expect(screen.getByText('-₦12,000')).toBeInTheDocument();
    expect(screen.getByText('₦108,000')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /VIP5000/i }));
    expect(onSelectCode).toHaveBeenCalledWith('VIP5000');
  });

  it('computes flat discount for VIP5000 and respects hidden attribute', () => {
    const { container } = render(
      <DiscountsPreviewPanel
        hidden
        appliedCode="VIP5000"
        onSelectCode={vi.fn()}
      />
    );

    expect(screen.getByText('-₦5,000')).toBeInTheDocument();
    expect(screen.getByText('₦115,000')).toBeInTheDocument();
    expect(
      container.querySelector('#showcase-panel-discounts')
    ).toHaveAttribute('hidden');
  });
});
