import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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

  it('shows sign-in message on 401 and retries successfully when Try Again is clicked', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            policies: [],
            activatableItems: [],
            mycoverPublicKey: null,
            isTestMode: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

    render(<AssuranceHubClient />);

    expect(
      await screen.findByText(
        'Please sign in to view and manage your Ogabassey Assurance.'
      )
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));

    await waitFor(() => {
      expect(
        screen.getByText('No active protection policies yet')
      ).toBeInTheDocument();
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('keeps expired policies with ongoing nonterminal claims in activePolicies so claim actions stay accessible', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          policies: [
            {
              id: 'pol-exp-claim',
              orderId: null,
              orderNumber: null,
              orderDelivered: true,
              policyNumber: 'MCA-EXP-CLM-1',
              provider: 'Sovereign Trust Insurance Plc',
              mycoverProductId: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
              status: 'expired',
              coverage: 500_000,
              premium: 25_000,
              startDate: '2025-01-01T00:00:00Z',
              expiryDate: '2026-01-01T00:00:00Z',
              certificateUrl: null,
              inspectionStatus: 'completed',
              inspectionLink: null,
              claimLink: 'https://claim.mycover.ai/open-1',
              claimStatus: 'under_review',
              claimStage: 'Assessment',
              claimProgress: 'Awaiting repair quote',
              claimComment: null,
              itemsInsured: { product_name: 'Pixel 9 Pro' },
            },
            {
              id: 'pol-exp-done',
              orderId: null,
              orderNumber: null,
              orderDelivered: true,
              policyNumber: 'MCA-EXP-OLD-2',
              provider: 'Sovereign Trust Insurance Plc',
              mycoverProductId: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
              status: 'expired',
              coverage: 200_000,
              premium: 10_000,
              startDate: '2024-01-01T00:00:00Z',
              expiryDate: '2025-01-01T00:00:00Z',
              certificateUrl: null,
              inspectionStatus: 'completed',
              inspectionLink: null,
              claimLink: null,
              claimStatus: 'None',
              claimStage: null,
              claimProgress: null,
              claimComment: null,
              itemsInsured: { product_name: 'Old Watch' },
            },
          ],
          activatableItems: [],
          mycoverPublicKey: 'mc_pk_test_1',
          isTestMode: true,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    render(<AssuranceHubClient />);

    expect(await screen.findByText('Pixel 9 Pro')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Report Damage / File a Claim' })
    ).toBeInTheDocument();
    expect(screen.getByText(/Old Watch/)).toBeInTheDocument();
    expect(
      screen.getByRole('heading', {
        level: 2,
        name: 'Active & Processing Policies',
      })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 2, name: 'Past & Expired Policies' })
    ).toBeInTheDocument();
  });

  it('reconciles a processing customer activation via Check Status without creating a new activation', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            policies: [
              {
                id: 'pol-proc-1',
                orderId: 'order-9',
                orderItemId: 'item-9',
                orderNumber: 'OG-1009',
                policyType: 'gadget',
                mycoverProductId: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
                policyNumber: null,
                provider: 'Sovereign Trust Insurance Plc',
                status: 'processing',
                source: 'customer_activation',
                startDate: null,
                expiryDate: null,
                premium: 25_000,
                coverage: 500_000,
                itemsInsured: { product_name: 'iPhone 15' },
                claimStatus: 'None',
                claimStage: null,
                claimProgress: null,
                claimComment: null,
                certificateUrl: null,
                claimLink: null,
                inspectionLink: null,
                inspectionStatus: 'pending',
                activationFailureReason: null,
                orderDelivered: true,
              },
            ],
            activatableItems: [],
            mycoverPublicKey: 'mc_pk_test_1',
            isTestMode: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            policies: [
              {
                id: 'pol-proc-1',
                orderId: 'order-9',
                orderItemId: 'item-9',
                orderNumber: 'OG-1009',
                policyType: 'gadget',
                mycoverProductId: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
                policyNumber: 'MCA-RECON-9',
                provider: 'Sovereign Trust Insurance Plc',
                status: 'active',
                source: 'customer_activation',
                startDate: null,
                expiryDate: null,
                premium: 25_000,
                coverage: 500_000,
                itemsInsured: { product_name: 'iPhone 15' },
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
            activatableItems: [],
            mycoverPublicKey: 'mc_pk_test_1',
            isTestMode: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

    mockFetchWithCsrf.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          policyId: 'pol-proc-1',
          status: 'active',
          policyNumber: 'MCA-RECON-9',
          alreadyExisted: true,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    render(<AssuranceHubClient />);

    const checkBtn = await screen.findByRole('button', {
      name: 'Check Status',
    });
    fireEvent.click(checkBtn);

    await waitFor(() => {
      expect(mockFetchWithCsrf).toHaveBeenCalledWith(
        '/api/insurance/reconcile',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ policyId: 'pol-proc-1' }),
        })
      );
    });
    expect(await screen.findByText(/MCA-RECON-9/)).toBeInTheDocument();
  });
});
