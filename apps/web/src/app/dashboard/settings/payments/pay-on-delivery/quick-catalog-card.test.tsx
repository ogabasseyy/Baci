import type { PayOnDeliveryManagementState } from '@baci/shared/contracts';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  searchPodTargets: vi.fn(),
}));

vi.mock('./pod-api', () => ({
  searchPodTargets: mocks.searchPodTargets,
}));

import { PodQuickCatalogCard } from './quick-catalog-card';

const BASE_STATE: PayOnDeliveryManagementState = {
  settings: {
    masterEnabled: true,
    currency: 'NGN',
    locationMode: 'all',
    minimumProductSubtotal: null,
    maximumProductSubtotal: null,
    settingsVersion: 2,
    activeAllowRuleCount: 0,
  },
  locations: [],
  shippingZones: [],
  merchantCountryCode: 'NG',
  rules: [],
};

describe('PodQuickCatalogCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.searchPodTargets.mockResolvedValue([
      { id: 'brand-tecno', label: 'Tecno', subtitle: null, isActive: true },
      { id: 'brand-samsung', label: 'Samsung', subtitle: null, isActive: true },
    ]);
  });

  it('lets merchants allow Tecno in one click without opening a modal', async () => {
    const onToggleBrandAllow = vi.fn();
    render(
      <PodQuickCatalogCard
        merchantId="merchant-1"
        state={BASE_STATE}
        busy={false}
        onAllowAllProducts={vi.fn()}
        onSwitchToSelectedOnly={vi.fn()}
        onToggleBrandAllow={onToggleBrandAllow}
        onAddException={vi.fn()}
        onOpenRuleEditor={vi.fn()}
      />
    );

    const tecnoChip = await screen.findByRole('button', { name: 'Tecno' });
    expect(tecnoChip).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(tecnoChip);

    expect(onToggleBrandAllow).toHaveBeenCalledWith(
      { id: 'brand-tecno', label: 'Tecno', subtitle: null, isActive: true },
      null
    );
  });

  it('switches cleanly between All products and Selected only modes', async () => {
    const onAllowAllProducts = vi.fn();
    const onSwitchToSelectedOnly = vi.fn();
    const allowAllRule = {
      id: 'rule-all',
      targetType: 'all' as const,
      targetId: null,
      targetLabel: 'All products',
      isTargetValid: true,
      effect: 'allow' as const,
      minimumProductSubtotal: null,
      maximumProductSubtotal: null,
      active: true,
      rowVersion: 1,
      updatedAt: '2026-12-03T00:00:00Z',
    };

    const { rerender } = render(
      <PodQuickCatalogCard
        merchantId="merchant-1"
        state={BASE_STATE}
        busy={false}
        onAllowAllProducts={onAllowAllProducts}
        onSwitchToSelectedOnly={onSwitchToSelectedOnly}
        onToggleBrandAllow={vi.fn()}
        onAddException={vi.fn()}
        onOpenRuleEditor={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'All products' }));
    expect(onAllowAllProducts).toHaveBeenCalledTimes(1);

    rerender(
      <PodQuickCatalogCard
        merchantId="merchant-1"
        state={{ ...BASE_STATE, rules: [allowAllRule] }}
        busy={false}
        onAllowAllProducts={onAllowAllProducts}
        onSwitchToSelectedOnly={onSwitchToSelectedOnly}
        onToggleBrandAllow={vi.fn()}
        onAddException={vi.fn()}
        onOpenRuleEditor={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(
        screen.getByText(/all products in your catalog qualify/i)
      ).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Selected only' }));
    expect(onSwitchToSelectedOnly).toHaveBeenCalledWith(allowAllRule);
  });

  it('shows brand-load error and retry action even when saved brand selections exist', async () => {
    mocks.searchPodTargets
      .mockRejectedValueOnce(new Error('Network error'))
      .mockResolvedValueOnce([
        {
          id: 'brand-samsung',
          label: 'Samsung',
          subtitle: null,
          isActive: true,
        },
      ]);
    render(
      <PodQuickCatalogCard
        merchantId="merchant-1"
        state={{
          ...BASE_STATE,
          rules: [
            {
              id: 'rule-tecno',
              targetType: 'brand',
              targetId: 'brand-tecno',
              targetLabel: 'Tecno',
              isTargetValid: true,
              effect: 'allow',
              minimumProductSubtotal: null,
              maximumProductSubtotal: null,
              active: true,
              rowVersion: 1,
              updatedAt: '2026-12-03T00:00:00Z',
            },
          ],
        }}
        busy={false}
        onAllowAllProducts={vi.fn()}
        onSwitchToSelectedOnly={vi.fn()}
        onToggleBrandAllow={vi.fn()}
        onAddException={vi.fn()}
        onOpenRuleEditor={vi.fn()}
      />
    );

    expect(
      await screen.findByText(/couldn't load brands/i)
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tecno' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(
      await screen.findByRole('button', { name: 'Samsung' })
    ).toBeInTheDocument();
  });

  it('uses server-preloaded initialBrands on mount and clears search errors when filter is cleared', async () => {
    const nineBrands = Array.from({ length: 9 }, (_, i) => ({
      id: `brand-${i}`,
      label: i === 0 ? 'Tecno' : `Brand ${i}`,
      subtitle: null,
      isActive: true,
    }));
    mocks.searchPodTargets.mockRejectedValueOnce(new Error('network error'));

    render(
      <PodQuickCatalogCard
        merchantId="merchant-1"
        state={BASE_STATE}
        initialBrands={nineBrands}
        busy={false}
        onAllowAllProducts={vi.fn()}
        onSwitchToSelectedOnly={vi.fn()}
        onToggleBrandAllow={vi.fn()}
        onAddException={vi.fn()}
        onOpenRuleEditor={vi.fn()}
      />
    );

    expect(screen.getByRole('button', { name: 'Tecno' })).toBeInTheDocument();
    expect(mocks.searchPodTargets).not.toHaveBeenCalled();

    const searchInput = screen.getByRole('searchbox', {
      name: /filter brands/i,
    });
    fireEvent.change(searchInput, { target: { value: 'xyz' } });
    expect(
      await screen.findByText(/couldn't load brands/i)
    ).toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: '' } });
    await waitFor(() => {
      expect(
        screen.queryByText(/couldn't load brands/i)
      ).not.toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Tecno' })).toBeInTheDocument();
  });
});
