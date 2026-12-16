import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockMycoverSdk = vi.fn();
const mockFetchWithCsrf = vi.fn();

vi.mock('@/lib/api-client', () => ({
  fetchWithCsrf: (...args: unknown[]) => mockFetchWithCsrf(...args),
}));

vi.mock('@mycoverai/mca-javascript-sdk', () => ({
  default: (...args: unknown[]) => mockMycoverSdk(...args),
}));

vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchant: () => ({
    merchant: { id: 'merch-1' },
    basePath: '/ogabassey',
  }),
}));

vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock('./assurance-activation-dialog', () => ({
  AssuranceActivationDialog: ({
    item,
    open,
  }: {
    item: { name: string } | null;
    open: boolean;
  }) =>
    open && item ? (
      <div data-testid="mock-activation-dialog">Activating {item.name}</div>
    ) : null,
}));

import { AssuranceHubClient } from './assurance-hub-client';

describe('AssuranceHubClient', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockMycoverSdk.mockReset();
    mockFetchWithCsrf.mockReset();
  });

  it('renders activatable items, expiring warning, inspection CTA, and claim actions', async () => {
    const expiringSoon = new Date(
      Date.now() + 5 * 24 * 60 * 60 * 1000
    ).toISOString();

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          mycoverPublicKey: 'mc_pk_test_1',
          isTestMode: true,
          activatableItems: [
            {
              orderId: 'order-1',
              orderNumber: 'OG-1001',
              orderItemId: 'item-1',
              productId: 'prod-1',
              name: 'iPhone 16 Pro Max',
              price: 1_800_000,
              assuranceFee: 90_000,
              deviceType: 'Phone',
              deviceMake: 'Apple',
              deviceModel: 'iPhone 16 Pro Max',
              deviceColor: 'Black',
              imei: '356938035643809',
              serialNumber: null,
              imageUrl: null,
              deliveredAt: '2026-12-01T10:00:00Z',
              mycoverProductId: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
            },
          ],
          policies: [
            {
              id: 'pol-inspect',
              orderId: 'order-2',
              orderItemId: 'item-2',
              orderNumber: 'OG-1002',
              policyType: 'gadget',
              mycoverProductId: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
              policyNumber: 'MCA-INSP-1',
              provider: 'Sovereign Trust Insurance Plc',
              status: 'active',
              source: 'customer_activation',
              startDate: '2026-01-01T00:00:00Z',
              expiryDate: expiringSoon,
              premium: 40_000,
              coverage: 800_000,
              itemsInsured: {
                product_name: 'MacBook Air M3',
                serial_number: 'C02YM1234567',
              },
              claimStatus: 'None',
              claimStage: null,
              claimProgress: null,
              claimComment: null,
              certificateUrl: null,
              claimLink: null,
              inspectionLink: 'https://inspect.mycover.ai/check-1',
              inspectionStatus: 'pending',
              activationFailureReason: null,
              orderDelivered: true,
            },
            {
              id: 'pol-sdk-claim',
              orderId: null,
              orderItemId: null,
              orderNumber: null,
              policyType: 'gadget',
              mycoverProductId: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
              policyNumber: 'MCA-CLM-2',
              provider: 'Sovereign Trust Insurance Plc',
              status: 'active',
              source: 'mycover_import',
              startDate: '2026-01-01T00:00:00Z',
              expiryDate: '2028-01-01T00:00:00Z',
              premium: 50_000,
              coverage: 1_000_000,
              itemsInsured: { product_name: 'Samsung Galaxy S24' },
              claimStatus: 'None',
              claimStage: null,
              claimProgress: null,
              claimComment: null,
              certificateUrl: null,
              claimLink: null,
              inspectionLink: null,
              inspectionStatus: 'completed',
              activationFailureReason: null,
              orderDelivered: true,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

    render(<AssuranceHubClient />);

    expect(await screen.findByText('Ready to Activate')).toBeInTheDocument();
    expect(screen.getByText('iPhone 16 Pro Max')).toBeInTheDocument();
    expect(screen.getByText(/Protection Expiring Soon:/)).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: 'Complete Pre-Loss Inspection' })
    );
    expect(openSpy).toHaveBeenCalledWith(
      'https://inspect.mycover.ai/check-1',
      '_blank',
      'noopener,noreferrer'
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Report Damage / File a Claim' })
    );
    expect(mockMycoverSdk).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'claim',
        pk: 'mc_pk_test_1',
        pid: ['eec0711c-1e4a-453b-a26c-2726e0a1a7cc'],
        policy_number: 'MCA-CLM-2',
      })
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Activate Protection' })
    );
    expect(screen.getByTestId('mock-activation-dialog')).toHaveTextContent(
      'Activating iPhone 16 Pro Max'
    );
    openSpy.mockRestore();
  });

  it('passes full claim prefill and launches renewal SDK with payment_option gateway', async () => {
    const expiringSoon = new Date(
      Date.now() + 10 * 24 * 60 * 60 * 1000
    ).toISOString();

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          mycoverPublicKey: 'mc_pk_test_1',
          isTestMode: true,
          activatableItems: [],
          policies: [
            {
              id: 'pol-prefill',
              orderId: 'order-9',
              orderItemId: 'item-9',
              orderNumber: 'OG-1009',
              policyType: 'gadget',
              mycoverProductId: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
              mycoverPolicyId: 'mc-pol-999',
              claimId: 'mc-clm-777',
              policyNumber: 'MCA-CLM-999',
              provider: 'Sovereign Trust Insurance Plc',
              status: 'active',
              source: 'customer_activation',
              startDate: '2026-01-01T00:00:00Z',
              expiryDate: expiringSoon,
              coverage: 1_200_000,
              premium: 60_000,
              customerEmail: 'ada@example.com',
              customerName: 'Ada Lovelace',
              customerPhone: '08012345678',
              itemsInsured: {
                device_make: 'Apple',
                device_model: 'iPhone 15 Pro',
                device_color: 'Titanium',
                imei: '356938035643999',
              },
              inspectionStatus: 'completed',
              inspectionLink: null,
              claimStatus: '',
              claimStage: null,
              claimProgress: null,
              claimComment: null,
              claimLink: null,
              activationFailureReason: null,
              orderDelivered: true,
              certificateUrl: null,
            },
          ],
        }),
        { status: 200 }
      )
    );

    render(<AssuranceHubClient />);

    const claimBtn = await screen.findByRole('button', {
      name: 'Report Damage / File a Claim',
    });
    fireEvent.click(claimBtn);

    expect(mockMycoverSdk).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'claim',
        pk: 'mc_pk_test_1',
        pid: ['eec0711c-1e4a-453b-a26c-2726e0a1a7cc'],
        policy_id: 'mc-pol-999',
        policy_number: 'MCA-CLM-999',
        claim_id: 'mc-clm-777',
        claim_type: 'Gadget',
        email: 'ada@example.com',
        phone: '08012345678',
        customer_name: 'Ada Lovelace',
        first_name: 'Ada',
      })
    );

    fireEvent.click(screen.getByRole('button', { name: 'Renew Policy' }));

    expect(mockMycoverSdk).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'renewal',
        pk: 'mc_pk_test_1',
        pid: ['eec0711c-1e4a-453b-a26c-2726e0a1a7cc'],
        policy_id: 'mc-pol-999',
        policy_number: 'MCA-CLM-999',
        payment_option: 'gateway',
        email: 'ada@example.com',
      })
    );
  });
});
