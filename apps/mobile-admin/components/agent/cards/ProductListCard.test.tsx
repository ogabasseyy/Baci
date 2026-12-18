import {
  MERCHANT_AGENT_CONTRACT_VERSION,
  type ProductListOutput,
} from '@baci/shared/contracts';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LIGHT_COLORS } from '@/constants/theme';

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({ colors: LIGHT_COLORS, isDark: false }),
}));

vi.mock('expo-router', () => ({
  router: { push: vi.fn() },
}));

import { ProductListCard } from './ProductListCard';

describe('ProductListCard inventory mode controls', () => {
  it('renders Restock +5 ONLY for simple count products, Manage Units for serialized, Untracked for unmanaged, and Open Editor for multi-variant', () => {
    const data: ProductListOutput = {
      contractVersion: MERCHANT_AGENT_CONTRACT_VERSION,
      scope: 'branch',
      branchName: 'Ikeja Branch A',
      query: null,
      lowStockOnly: false,
      items: [
        {
          id: 'f1111111-1111-4111-8111-111111111111',
          name: 'Count Charger',
          slug: 'count-charger',
          sku: 'CH1',
          status: 'active',
          price: 25000,
          currency: 'NGN',
          imageUrl: null,
          hasVariants: false,
          variantModel: 'legacy',
          trackingMode: 'count',
          manageStock: true,
          stockScope: 'merchant_wide',
          availableStock: 4,
          totalMerchantUnits: null,
          lowStockThreshold: 5,
          canQuickRestock: true,
          canQuickPriceEdit: true,
          requiresProductEditor: false,
        },
        {
          id: 'f2222222-2222-4222-8222-222222222222',
          name: 'Unmanaged Service',
          slug: 'unmanaged-service',
          sku: 'SV1',
          status: 'active',
          price: 15000,
          currency: 'NGN',
          imageUrl: null,
          hasVariants: false,
          variantModel: 'legacy',
          trackingMode: 'unmanaged',
          manageStock: false,
          stockScope: 'merchant_wide',
          availableStock: null,
          totalMerchantUnits: null,
          lowStockThreshold: 5,
          canQuickRestock: false,
          canQuickPriceEdit: true,
          requiresProductEditor: false,
        },
        {
          id: 'f3333333-3333-4333-8333-333333333333',
          name: 'Hidden Anchor Serialized Phone',
          slug: 'serialized-phone',
          sku: 'PH1',
          status: 'active',
          price: 450000,
          currency: 'NGN',
          imageUrl: null,
          hasVariants: false,
          variantModel: 'legacy',
          trackingMode: 'serialized_strict',
          manageStock: true,
          stockScope: 'branch',
          availableStock: 3,
          totalMerchantUnits: 5,
          lowStockThreshold: 2,
          canQuickRestock: false,
          canQuickPriceEdit: true,
          requiresProductEditor: false,
        },
        {
          id: 'f5555555-5555-4555-8555-555555555555',
          name: 'SKU Matrix Laptop',
          slug: 'sku-matrix-laptop',
          sku: 'LP1',
          status: 'active',
          price: 850000,
          currency: 'NGN',
          imageUrl: null,
          hasVariants: true,
          variantModel: 'sku_matrix',
          trackingMode: 'count',
          manageStock: true,
          stockScope: 'merchant_wide',
          availableStock: 4,
          totalMerchantUnits: null,
          lowStockThreshold: 2,
          canQuickRestock: false,
          canQuickPriceEdit: false,
          requiresProductEditor: true,
        },
      ],
    };

    const quickPromptSpy = vi.fn();
    render(
      <ProductListCard
        data={data}
        onDismissSheet={vi.fn()}
        onQuickPrompt={quickPromptSpy}
      />
    );

    const restockButtons = screen.getAllByRole('button', {
      name: 'Restock +5',
    });
    expect(restockButtons).toHaveLength(1);
    fireEvent.click(restockButtons[0]);
    expect(quickPromptSpy).toHaveBeenCalledWith(
      'Propose adding 5 units to stock for Count Charger (f1111111-1111-4111-8111-111111111111) using current inventory'
    );
    expect(screen.getByRole('button', { name: 'Manage Units' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open Editor' })).toBeTruthy();
    expect(screen.getAllByText('Untracked').length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByText(/3 units · Ikeja Branch A \(5 total\)/)
    ).toBeTruthy();
  });

  it('preserves fractional product prices instead of rounding', () => {
    const data: ProductListOutput = {
      contractVersion: MERCHANT_AGENT_CONTRACT_VERSION,
      scope: 'merchant_wide',
      branchName: null,
      query: null,
      lowStockOnly: false,
      items: [
        {
          id: 'f9999999-1111-4111-8111-111111111111',
          name: 'USB Adapter',
          slug: 'usb-adapter',
          sku: 'UA1',
          status: 'active',
          price: 19.95,
          currency: 'USD',
          imageUrl: null,
          hasVariants: false,
          variantModel: 'legacy',
          trackingMode: 'count',
          manageStock: true,
          stockScope: 'merchant_wide',
          availableStock: 8,
          totalMerchantUnits: null,
          lowStockThreshold: 5,
          canQuickRestock: true,
          canQuickPriceEdit: true,
          requiresProductEditor: false,
        },
      ],
    };

    render(
      <ProductListCard
        data={data}
        onDismissSheet={vi.fn()}
        onQuickPrompt={vi.fn()}
      />
    );

    expect(screen.getByText('USD 19.95')).toBeTruthy();
  });
});
