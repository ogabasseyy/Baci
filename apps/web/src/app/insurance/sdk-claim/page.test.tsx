import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  sdkClaimClient: vi.fn(),
}));

vi.mock('@/env', () => ({
  getMyCoverGadgetProductId: () => 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
  getMyCoverLaptopProductId: () => '5776bfc5-a387-4980-8ca4-708c0f083314',
  getMyCoverPublicKey: () => 'mc_pk_test_123',
}));

vi.mock('./sdk-claim-client', () => ({
  SdkClaimClient: (props: {
    publicKey: string | null;
    productId: string | null;
    policyNumber: string | null;
    email: string | null;
  }) => {
    mocks.sdkClaimClient(props);
    return (
      <div data-testid="sdk-claim-client">
        {props.productId
          ? `pid:${props.productId}`
          : 'Claim Window Unavailable'}
      </div>
    );
  },
}));

import { resolveAllowedProductId, SdkClaimContent } from './sdk-claim-content';

describe('SdkClaimPage', () => {
  it('defaults to configured gadget product id when pid is omitted', async () => {
    mocks.sdkClaimClient.mockClear();
    expect(resolveAllowedProductId(undefined)).toBe(
      'eec0711c-1e4a-453b-a26c-2726e0a1a7cc'
    );

    render(
      await SdkClaimContent({
        searchParams: Promise.resolve({ policyNumber: 'POL-1' }),
      })
    );

    expect(
      screen.getByText('pid:eec0711c-1e4a-453b-a26c-2726e0a1a7cc')
    ).toBeInTheDocument();
  });

  it('allows configured laptop product id', async () => {
    mocks.sdkClaimClient.mockClear();
    render(
      await SdkClaimContent({
        searchParams: Promise.resolve({
          pid: '5776bfc5-a387-4980-8ca4-708c0f083314',
        }),
      })
    );

    expect(
      screen.getByText('pid:5776bfc5-a387-4980-8ca4-708c0f083314')
    ).toBeInTheDocument();
  });

  it('rejects unconfigured pid query parameters', async () => {
    mocks.sdkClaimClient.mockClear();
    expect(
      resolveAllowedProductId('00000000-0000-4000-8000-000000000000')
    ).toBeNull();

    render(
      await SdkClaimContent({
        searchParams: Promise.resolve({
          pid: '00000000-0000-4000-8000-000000000000',
        }),
      })
    );

    expect(screen.getByText('Claim Window Unavailable')).toBeInTheDocument();
  });
});
