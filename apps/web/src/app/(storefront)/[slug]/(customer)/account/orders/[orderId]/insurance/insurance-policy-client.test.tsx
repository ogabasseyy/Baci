import mycoverai from '@mycoverai/mca-javascript-sdk';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InsurancePolicyClient } from './insurance-policy-client';
import type { Policy } from './insurance-policy-types';

const mockBack = vi.fn();
const mockRefresh = vi.fn();
const mockFetchWithCsrf = vi.fn();

vi.mock('@/lib/api-client', () => ({
  fetchWithCsrf: (...args: unknown[]) => mockFetchWithCsrf(...args),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ back: mockBack, refresh: mockRefresh }),
}));

vi.mock('@mycoverai/mca-javascript-sdk', () => ({
  default: vi.fn(),
}));

const basePolicy: Policy = {
  certificateUrl: 'https://cdn.example.test/policy.pdf',
  claimComment: null,
  claimLink: 'https://mycover.ai/purchase?q=claim',
  claimProgress: null,
  claimStage: null,
  claimStatus: 'None',
  coverage: 250000,
  customer_email: 'customer@example.test',
  expiryDate: '2027-06-25T00:00:00.000Z',
  id: 'policy-1',
  inspectionLink: null,
  inspectionStatus: 'completed',
  itemsInsured: {
    imei: '123456789012345',
    product_id: 'product-1',
    product_name: 'iPhone 15',
  },
  orderDelivered: true,
  policyNumber: 'MC-2048',
  premium: 2500,
  provider: 'Sovereign Trust',
  startDate: '2026-06-25T00:00:00.000Z',
  status: 'active',
};

describe('InsurancePolicyClient', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(window, 'open').mockImplementation(() => null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  // Legacy policies (or missed webhooks) carry no hosted claim_link, so the
  // page falls back to the public-key SDK modal.
  const sdkPolicy: Policy = {
    ...basePolicy,
    claimLink: null,
    claimStatus: 'None',
    inspectionLink: null,
    inspectionStatus: 'completed',
  };

  it('falls back to the public-key SDK when no hosted claim link exists', () => {
    vi.stubEnv('NEXT_PUBLIC_MYCOVER_PUBLIC_KEY', 'pk_test');

    render(
      <InsurancePolicyClient initialResult={{ policy: sdkPolicy, error: '' }} />
    );

    fireEvent.click(screen.getByRole('button', { name: /file a claim/i }));

    expect(window.open).not.toHaveBeenCalled();
    expect(vi.mocked(mycoverai)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'claim',
        pk: 'pk_test',
        pid: ['product-1'],
      })
    );
  });

  it('surfaces a configuration error when the SDK public key is missing', () => {
    vi.stubEnv('NEXT_PUBLIC_MYCOVER_PUBLIC_KEY', '');

    render(
      <InsurancePolicyClient initialResult={{ policy: sdkPolicy, error: '' }} />
    );

    fireEvent.click(screen.getByRole('button', { name: /file a claim/i }));

    expect(vi.mocked(mycoverai)).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(
      /Missing Configuration/i
    );
  });

  it('surfaces a product configuration error when no product id is available', () => {
    vi.stubEnv('NEXT_PUBLIC_MYCOVER_PUBLIC_KEY', 'pk_test');
    vi.stubEnv('NEXT_PUBLIC_MYCOVER_GADGET_PRODUCT_ID', '');

    render(
      <InsurancePolicyClient
        initialResult={{
          error: '',
          policy: {
            ...sdkPolicy,
            itemsInsured: { imei: '123456789012345', product_name: 'iPhone' },
          },
        }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /file a claim/i }));

    expect(vi.mocked(mycoverai)).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(
      /Missing Product Configuration/i
    );
  });

  it('renders server-fetched policy data and opens the hosted claim flow', () => {
    render(
      <InsurancePolicyClient
        initialResult={{ policy: basePolicy, error: '' }}
      />
    );

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Ogabassey Assurance'
    );
    expect(screen.getByText('MC-2048')).toBeInTheDocument();
    expect(screen.queryByText(/loading/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /file a claim/i }));

    expect(window.open).toHaveBeenCalledWith(
      'https://mycover.ai/purchase?q=claim',
      '_blank',
      'noopener,noreferrer'
    );
  });

  it('requires HTTPS certificate links and surfaces claim progress', () => {
    render(
      <InsurancePolicyClient
        initialResult={{
          error: '',
          policy: {
            ...basePolicy,
            certificateUrl: 'http://cdn.example.test/policy.pdf',
            claimProgress: 'Awaiting repair quote',
            claimStatus: 'offer_sent',
          },
        }}
      />
    );

    expect(
      screen.queryByRole('link', { name: /download certificate/i })
    ).toBeNull();
    expect(
      screen.getByText('Progress: Awaiting repair quote')
    ).toBeInTheDocument();
  });

  it('renders the server-fetched error state without a client fetch', () => {
    render(
      <InsurancePolicyClient
        initialResult={{ policy: null, error: 'No active policy.' }}
      />
    );

    expect(screen.getByText('Policy Not Found')).toBeInTheDocument();
    expect(screen.getByText('No active policy.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /go back/i }));

    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it('keeps remaining activatable items visible alongside an existing policy', () => {
    render(
      <InsurancePolicyClient
        initialResult={{
          error: '',
          policy: basePolicy,
          activatableItems: [
            {
              orderId: 'order-1',
              orderNumber: 'ORD-1',
              orderItemId: 'item-2',
              productId: 'prod-2',
              name: 'MacBook Air M3',
              price: 1800000,
              assuranceFee: 90000,
              deviceType: 'Laptop',
              deviceMake: 'Apple',
              deviceModel: 'MacBook Air M3',
              deviceColor: 'Silver',
              imei: null,
              serialNumber: 'C02XYZ123456',
              imageUrl: null,
              deliveredAt: '2026-12-01T00:00:00Z',
              mycoverProductId: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
            },
          ],
        }}
      />
    );

    expect(screen.getByText('MC-2048')).toBeInTheDocument();
    expect(screen.getByText('MacBook Air M3')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /activate protection/i })
    ).toBeInTheDocument();
  });

  it('checks status for processing customer activation policies and refreshes', async () => {
    mockFetchWithCsrf.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          policyId: 'policy-proc',
          status: 'active',
          policyNumber: 'MC-NEW-1',
          alreadyExisted: true,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    render(
      <InsurancePolicyClient
        initialResult={{
          error: '',
          policy: {
            ...basePolicy,
            id: 'policy-proc',
            status: 'processing',
            source: 'customer_activation',
            policyNumber: '',
            claimLink: null,
            inspectionStatus: 'pending',
          },
        }}
      />
    );

    fireEvent.click(
      screen.getByRole('button', { name: /check activation status/i })
    );

    await waitFor(() => {
      expect(mockFetchWithCsrf).toHaveBeenCalledWith(
        '/api/insurance/reconcile',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ policyId: 'policy-proc' }),
        })
      );
    });
    await waitFor(() => {
      expect(mockRefresh).toHaveBeenCalledTimes(1);
    });
  });
});
