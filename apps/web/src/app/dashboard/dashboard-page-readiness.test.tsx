import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DashboardPageReadiness } from './dashboard-page-readiness';

vi.mock('@/components/dashboard/first-product-bridge', () => ({
  FirstProductBridge: ({
    merchantId,
    onDismiss,
    onProductCreated,
  }: {
    merchantId: string;
    onDismiss: () => void;
    onProductCreated: () => void;
  }) => (
    <div>
      <span>First product bridge for {merchantId}</span>
      <button onClick={onProductCreated} type="button">
        Mock Create Product
      </button>
      <button onClick={onDismiss} type="button">
        Mock Dismiss
      </button>
    </div>
  ),
}));

vi.mock('@/components/dashboard/setup-checklist', () => ({
  SetupChecklist: ({ merchantId }: { merchantId: string }) => (
    <div>Checklist for {merchantId}</div>
  ),
}));

vi.mock('@/components/dashboard/store-build-status-card', () => ({
  StoreBuildStatusCard: ({ merchantId }: { merchantId: string }) => (
    <div>Build status for {merchantId}</div>
  ),
}));

describe('DashboardPageReadiness', () => {
  afterEach(() => {
    window.history.replaceState({}, '', '/dashboard');
  });

  it('does not render merchant readiness without a merchant identifier', () => {
    const { container } = render(<DashboardPageReadiness />);

    expect(container).toBeEmptyDOMElement();
  });

  it('binds both readiness surfaces to the current merchant', () => {
    render(<DashboardPageReadiness merchantId="merchant-1" />);

    expect(screen.getByText('Build status for merchant-1')).toBeInTheDocument();
    expect(screen.getByText('Checklist for merchant-1')).toBeInTheDocument();
    expect(
      screen.queryByText('First product bridge for merchant-1')
    ).not.toBeInTheDocument();
  });

  it('shows the first-product bridge when arriving from onboarding (?welcome=1) and cleans the query on dismiss', async () => {
    window.history.replaceState({}, '', '/dashboard?welcome=1');

    render(
      <DashboardPageReadiness
        businessName="Kemi Style"
        businessType="fashion"
        country="NG"
        merchantId="merchant-1"
      />
    );

    expect(
      await screen.findByText('First product bridge for merchant-1')
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Mock Dismiss' }));

    await waitFor(() => {
      expect(
        screen.queryByText('First product bridge for merchant-1')
      ).not.toBeInTheDocument();
    });
    expect(window.location.search).toBe('');
  });
});
