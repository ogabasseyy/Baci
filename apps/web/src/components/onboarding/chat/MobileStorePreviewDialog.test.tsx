import { DEFAULT_BRAND_COLORS } from '@baci/shared/onboarding-chat';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MobileStorePreviewDialog } from './MobileStorePreviewDialog';

vi.mock('@/components/onboarding-puck-preview', () => ({
  OnboardingPuckPreview: ({ businessName }: { businessName: string }) => (
    <section aria-label="Puck preview">{businessName}</section>
  ),
}));

describe('MobileStorePreviewDialog', () => {
  it('renders the storefront URL and live preview when open', () => {
    render(
      <MobileStorePreviewDialog
        open
        onOpenChange={vi.fn()}
        businessName="Kicks Hub"
        businessType="fashion"
        slug="kicks-hub"
        brandColors={DEFAULT_BRAND_COLORS}
      />
    );

    expect(screen.getByText('Live storefront preview')).toBeInTheDocument();
    expect(screen.getByText(/kicks-hub\./i)).toBeInTheDocument();
    expect(
      screen.getByRole('region', { name: 'Puck preview' })
    ).toHaveTextContent('Kicks Hub');
  });
});
