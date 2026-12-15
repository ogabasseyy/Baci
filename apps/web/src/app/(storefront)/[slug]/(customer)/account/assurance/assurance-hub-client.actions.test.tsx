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
  AssuranceActivationDialog: () => null,
}));

import { AssuranceHubClient } from './assurance-hub-client';

describe('AssuranceHubClient status & reconcile actions', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockMycoverSdk.mockReset();
    mockFetchWithCsrf.mockReset();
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
