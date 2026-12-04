import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const mocks = vi.hoisted(() => ({
  useMerchant: vi.fn(),
  useToast: vi.fn(),
  fetchPodManagementState: vi.fn(),
  savePodSettings: vi.fn(),
  upsertPodRule: vi.fn(),
  deletePodRule: vi.fn(),
  searchPodTargets: vi.fn(),
}));

vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchant: mocks.useMerchant,
}));
vi.mock('@/hooks/use-toast', () => ({
  useToast: mocks.useToast,
}));
vi.mock('./pod-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./pod-api')>();
  return {
    ...actual,
    fetchPodManagementState: mocks.fetchPodManagementState,
    savePodSettings: mocks.savePodSettings,
    upsertPodRule: mocks.upsertPodRule,
    deletePodRule: mocks.deletePodRule,
    searchPodTargets: mocks.searchPodTargets,
  };
});

import { PayOnDeliverySettingsClient as PayOnDeliverySettingsPage } from './pay-on-delivery-client';
import { PodApiConflictError } from './pod-api';

const MERCHANT_ID = '00000000-0000-4000-8000-000000000001';

describe('PayOnDeliverySettingsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.useMerchant.mockReturnValue({
      merchant: { id: MERCHANT_ID },
      loading: false,
    });
    mocks.useToast.mockReturnValue({ toast: vi.fn() });
    mocks.searchPodTargets.mockResolvedValue([]);
  });

  it('shows empty-rules warning when POD is enabled with zero active allow rules and allows quick all-products setup', async () => {
    mocks.fetchPodManagementState.mockResolvedValue({
      settings: {
        masterEnabled: true,
        minimumProductSubtotal: null,
        maximumProductSubtotal: null,
        currency: 'NGN',
        settingsVersion: 1,
        activeAllowRuleCount: 0,
      },
      rules: [],
    });
    mocks.upsertPodRule.mockResolvedValue({
      settings: {
        masterEnabled: true,
        minimumProductSubtotal: null,
        maximumProductSubtotal: null,
        currency: 'NGN',
        settingsVersion: 2,
        activeAllowRuleCount: 1,
      },
      rules: [
        {
          id: '00000000-0000-4000-8000-000000000099',
          targetType: 'all',
          targetId: null,
          targetLabel: 'All products',
          isTargetValid: true,
          effect: 'allow',
          minimumProductSubtotal: null,
          maximumProductSubtotal: null,
          active: true,
          rowVersion: 1,
          updatedAt: '2026-12-01T10:00:00Z',
        },
      ],
    });

    render(<PayOnDeliverySettingsPage />);

    expect(
      await screen.findByText(
        /Pay on Delivery is turned on, but no products are eligible yet/i
      )
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: /Allow all products/i })
    );

    await waitFor(() => {
      expect(mocks.upsertPodRule).toHaveBeenCalledWith(
        expect.objectContaining({
          merchantId: MERCHANT_ID,
          ruleId: null,
          expectedRowVersion: 0,
          targetType: 'all',
          effect: 'allow',
        })
      );
    });
  });

  it('updates an existing active all-products deny rule in place when clicking Allow all products', async () => {
    const existingAllDenyId = '00000000-0000-4000-8000-000000000088';
    mocks.fetchPodManagementState.mockResolvedValue({
      settings: {
        masterEnabled: true,
        minimumProductSubtotal: null,
        maximumProductSubtotal: null,
        currency: 'NGN',
        settingsVersion: 5,
        activeAllowRuleCount: 0,
      },
      rules: [
        {
          id: existingAllDenyId,
          targetType: 'all',
          targetId: null,
          targetLabel: 'All products',
          isTargetValid: true,
          effect: 'deny',
          minimumProductSubtotal: null,
          maximumProductSubtotal: null,
          active: true,
          rowVersion: 3,
          updatedAt: '2026-12-01T10:00:00Z',
        },
      ],
    });
    mocks.upsertPodRule.mockResolvedValue({
      settings: {
        masterEnabled: true,
        minimumProductSubtotal: null,
        maximumProductSubtotal: null,
        currency: 'NGN',
        settingsVersion: 6,
        activeAllowRuleCount: 1,
      },
      rules: [],
    });

    render(<PayOnDeliverySettingsPage />);
    fireEvent.click(
      await screen.findByRole('button', { name: /Allow all products/i })
    );

    await waitFor(() => {
      expect(mocks.upsertPodRule).toHaveBeenCalledWith({
        merchantId: MERCHANT_ID,
        expectedSettingsVersion: 5,
        ruleId: existingAllDenyId,
        expectedRowVersion: 3,
        targetType: 'all',
        targetId: null,
        effect: 'allow',
        minimumProductSubtotal: null,
        maximumProductSubtotal: null,
        active: true,
      });
    });
  });

  it('refreshes the open editor rowVersion on 409 conflict and closes if the rule was deleted elsewhere', async () => {
    const toast = vi.fn();
    mocks.useToast.mockReturnValue({ toast });
    const ruleId = '00000000-0000-4000-8000-000000000077';
    const initialRule = {
      id: ruleId,
      targetType: 'all' as const,
      targetId: null,
      targetLabel: 'All products',
      isTargetValid: true,
      effect: 'allow' as const,
      minimumProductSubtotal: '10000.00',
      maximumProductSubtotal: '500000.00',
      active: true,
      rowVersion: 1,
      updatedAt: '2026-12-02T00:00:00Z',
    };
    const refreshedState = {
      settings: {
        masterEnabled: true,
        minimumProductSubtotal: null,
        maximumProductSubtotal: null,
        currency: 'NGN',
        locationMode: 'all' as const,
        settingsVersion: 2,
        activeAllowRuleCount: 1,
      },
      rules: [
        { ...initialRule, rowVersion: 2, minimumProductSubtotal: '12000.00' },
      ],
      locations: [],
      shippingZones: [],
      merchantCountryCode: 'NG',
    };

    mocks.fetchPodManagementState.mockResolvedValue({
      ...refreshedState,
      settings: { ...refreshedState.settings, settingsVersion: 1 },
      rules: [initialRule],
    });
    // First edit attempt conflicts with updated rule (rowVersion 2)
    mocks.upsertPodRule
      .mockRejectedValueOnce(
        new PodApiConflictError('Conflict', refreshedState)
      )
      // Second edit attempt conflicts because the rule was deleted elsewhere
      .mockRejectedValueOnce(
        new PodApiConflictError('Conflict', {
          ...refreshedState,
          settings: {
            ...refreshedState.settings,
            settingsVersion: 3,
            activeAllowRuleCount: 0,
          },
          rules: [],
        })
      );

    render(<PayOnDeliverySettingsPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Edit/i }));

    // Submit with stale rowVersion 1 -> refreshes open dialog to rowVersion 2
    fireEvent.click(screen.getByRole('button', { name: /Update rule/i }));
    await waitFor(() => {
      expect(mocks.upsertPodRule).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ ruleId, expectedRowVersion: 1 })
      );
    });
    await waitFor(() => {
      expect(screen.getByLabelText(/Min subtotal/i)).toHaveValue(12000);
    });

    // Retry submit uses refreshed rowVersion 2 -> deleted rule closes dialog
    fireEvent.click(screen.getByRole('button', { name: /Update rule/i }));
    await waitFor(() => {
      expect(mocks.upsertPodRule).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          ruleId,
          expectedSettingsVersion: 2,
          expectedRowVersion: 2,
        })
      );
    });
    await waitFor(() => {
      expect(
        screen.queryByRole('button', { name: /Update rule/i })
      ).not.toBeInTheDocument();
    });
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Rule removed elsewhere' })
    );
  });

  it('projects only allowed upsert fields when toggling an existing rule', async () => {
    const ruleId = '00000000-0000-4000-8000-000000000088';
    const existingRule = {
      id: ruleId,
      targetType: 'all' as const,
      targetId: null,
      targetLabel: 'All products',
      isTargetValid: true,
      effect: 'allow' as const,
      minimumProductSubtotal: '10000.00',
      maximumProductSubtotal: '500000.00',
      active: true,
      rowVersion: 4,
      updatedAt: '2026-12-02T00:00:00Z',
    };
    const state = {
      settings: {
        masterEnabled: true,
        minimumProductSubtotal: null,
        maximumProductSubtotal: null,
        currency: 'NGN',
        locationMode: 'all' as const,
        settingsVersion: 6,
        activeAllowRuleCount: 1,
      },
      rules: [existingRule],
      locations: [],
      shippingZones: [],
      merchantCountryCode: 'NG',
    };

    mocks.fetchPodManagementState.mockResolvedValue(state);
    mocks.upsertPodRule.mockResolvedValue({
      ...state,
      settings: { ...state.settings, settingsVersion: 7 },
      rules: [{ ...existingRule, active: false, rowVersion: 5 }],
    });

    render(<PayOnDeliverySettingsPage />);
    fireEvent.click(
      await screen.findByRole('switch', {
        name: /Toggle rule for All products/i,
      })
    );

    await waitFor(() => {
      expect(mocks.upsertPodRule).toHaveBeenCalledWith({
        merchantId: MERCHANT_ID,
        expectedSettingsVersion: 6,
        ruleId,
        expectedRowVersion: 4,
        targetType: 'all',
        targetId: null,
        effect: 'allow',
        minimumProductSubtotal: '10000.00',
        maximumProductSubtotal: '500000.00',
        active: false,
      });
    });
  });
});
