import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getMyCoverPublicKey: vi.fn(),
  verifySdkClaimToken: vi.fn(),
  sdkClaimClient: vi.fn(),
}));

vi.mock('@/lib/insurance/config', () => ({
  getMyCoverPublicKey: () => mocks.getMyCoverPublicKey(),
}));

vi.mock('@/lib/insurance/sdk-claim-token', () => ({
  verifySdkClaimToken: (token?: string) => mocks.verifySdkClaimToken(token),
}));

vi.mock('./sdk-claim-client', () => ({
  SdkClaimClient: (props: {
    publicKey: string | null;
    productId: string | null;
    policyNumber: string | null;
    email: string | null;
  }) => {
    mocks.sdkClaimClient(props);
    return <div data-testid="sdk-claim-client">{JSON.stringify(props)}</div>;
  },
}));

import { SdkClaimContent } from './sdk-claim-content';

describe('SdkClaimContent', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getMyCoverPublicKey.mockReturnValue('mc_pk_test_123');
  });

  it('passes verified claim token metadata and public key into SdkClaimClient', async () => {
    mocks.verifySdkClaimToken.mockReturnValueOnce({
      productId: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
      policyNumber: 'MC-2026-99',
      email: 'ada@example.com',
    });

    const node = await SdkClaimContent({
      searchParams: Promise.resolve({ token: 'signed-valid-token' }),
    });
    render(node);

    expect(mocks.verifySdkClaimToken).toHaveBeenCalledWith(
      'signed-valid-token'
    );
    expect(mocks.sdkClaimClient).toHaveBeenCalledWith({
      publicKey: 'mc_pk_test_123',
      productId: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
      policyId: null,
      policyNumber: 'MC-2026-99',
      claimId: null,
      email: 'ada@example.com',
      phone: null,
      customerName: null,
      action: 'claim',
    });
    expect(screen.getByTestId('sdk-claim-client')).toBeInTheDocument();
  });

  it('passes null claim fields when token is missing or invalid', async () => {
    mocks.getMyCoverPublicKey.mockReturnValueOnce(undefined);
    mocks.verifySdkClaimToken.mockReturnValueOnce(null);

    const node = await SdkClaimContent({
      searchParams: Promise.resolve({ token: 'bad-token' }),
    });
    render(node);

    expect(mocks.verifySdkClaimToken).toHaveBeenCalledWith('bad-token');
    expect(mocks.sdkClaimClient).toHaveBeenCalledWith({
      publicKey: null,
      productId: null,
      policyId: null,
      policyNumber: null,
      claimId: null,
      email: null,
      phone: null,
      customerName: null,
      action: 'claim',
    });
  });
});
