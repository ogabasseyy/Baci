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

import PayOnDeliverySettingsPage from './page';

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
          targetType: 'all',
          effect: 'allow',
        })
      );
    });
  });
});
