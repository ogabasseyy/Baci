import type {
  PayOnDeliveryManagementState,
  PayOnDeliveryRule,
} from '@baci/shared/contracts';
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

import { PayOnDeliverySettingsClient } from './pay-on-delivery-client';
import { PodApiConflictError } from './pod-api';

const MERCHANT_ID = '00000000-0000-4000-8000-000000000001';

function buildRule(
  overrides: Partial<PayOnDeliveryRule> = {}
): PayOnDeliveryRule {
  return {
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
    ...overrides,
  };
}

function buildState(
  overrides: Partial<PayOnDeliveryManagementState['settings']> = {},
  rules: PayOnDeliveryRule[] = []
): PayOnDeliveryManagementState {
  return {
    settings: {
      masterEnabled: true,
      minimumProductSubtotal: null,
      maximumProductSubtotal: null,
      currency: 'NGN',
      locationMode: 'all',
      settingsVersion: 1,
      activeAllowRuleCount: rules.filter(
        (r) => r.active && r.effect === 'allow'
      ).length,
      ...overrides,
    },
    rules,
    locations: [],
    shippingZones: [],
    merchantCountryCode: 'NG',
  };
}

describe('PayOnDeliverySettingsClient', () => {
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
    mocks.fetchPodManagementState.mockResolvedValue(buildState());
    mocks.upsertPodRule.mockResolvedValue(
      buildState({ settingsVersion: 2 }, [buildRule()])
    );

    render(<PayOnDeliverySettingsClient />);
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
    mocks.fetchPodManagementState.mockResolvedValue(
      buildState({ settingsVersion: 5 }, [
        buildRule({ id: existingAllDenyId, effect: 'deny', rowVersion: 3 }),
      ])
    );
    mocks.upsertPodRule.mockResolvedValue(
      buildState({ settingsVersion: 6, activeAllowRuleCount: 1 })
    );

    render(<PayOnDeliverySettingsClient />);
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
    const initialRule = buildRule({
      id: ruleId,
      minimumProductSubtotal: '10000.00',
      maximumProductSubtotal: '500000.00',
    });
    const refreshedState = buildState({ settingsVersion: 2 }, [
      { ...initialRule, rowVersion: 2, minimumProductSubtotal: '12000.00' },
    ]);

    mocks.fetchPodManagementState.mockResolvedValue(
      buildState({ settingsVersion: 1 }, [initialRule])
    );
    mocks.upsertPodRule
      .mockRejectedValueOnce(
        new PodApiConflictError('Conflict', refreshedState)
      )
      .mockRejectedValueOnce(
        new PodApiConflictError('Conflict', buildState({ settingsVersion: 3 }))
      );

    render(<PayOnDeliverySettingsClient />);
    fireEvent.click(await screen.findByRole('button', { name: /Edit/i }));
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
    const existingRule = buildRule({
      id: ruleId,
      minimumProductSubtotal: '10000.00',
      maximumProductSubtotal: '500000.00',
      rowVersion: 4,
    });
    const state = buildState({ settingsVersion: 6 }, [existingRule]);

    mocks.fetchPodManagementState.mockResolvedValue(state);
    mocks.upsertPodRule.mockResolvedValue(
      buildState({ settingsVersion: 7 }, [
        { ...existingRule, active: false, rowVersion: 5 },
      ])
    );

    render(<PayOnDeliverySettingsClient />);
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
