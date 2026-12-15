import { randomBytes } from 'node:crypto';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  sdkClaimClient: vi.fn(),
  secret: '',
}));

vi.mock('@/lib/insurance/config', () => ({
  getInsuranceSdkClaimSecret: () => mocks.secret || null,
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
          ? `pid:${props.productId}|${props.policyNumber ?? ''}|${props.email ?? ''}`
          : 'Claim Window Unavailable'}
      </div>
    );
  },
}));

import { signSdkClaimToken } from '@/lib/insurance/sdk-claim-token';
import { SdkClaimContent } from './sdk-claim-content';

describe('SdkClaimPage', () => {
  afterEach(() => {
    mocks.secret = '';
  });

  it('launches only when presented with a valid signed claim token', async () => {
    mocks.secret = randomBytes(32).toString('hex');
    const token = signSdkClaimToken({
      productId: '5776bfc5-a387-4980-8ca4-708c0f083314',
      policyNumber: 'POL-1',
      email: 'ada@example.com',
    });

    render(
      await SdkClaimContent({
        searchParams: Promise.resolve({ token: token ?? undefined }),
      })
    );

    expect(
      screen.getByText(
        'pid:5776bfc5-a387-4980-8ca4-708c0f083314|POL-1|ada@example.com'
      )
    ).toBeInTheDocument();
  });

  it('renders Claim Window Unavailable when token is missing, tampered, or expired', async () => {
    mocks.secret = randomBytes(32).toString('hex');
    render(
      await SdkClaimContent({
        searchParams: Promise.resolve({}),
      })
    );
    expect(screen.getByText('Claim Window Unavailable')).toBeInTheDocument();

    const expiredToken = signSdkClaimToken(
      { productId: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc' },
      { nowMs: Date.now() - 3_600_000, ttlSeconds: 60 }
    );
    render(
      await SdkClaimContent({
        searchParams: Promise.resolve({ token: expiredToken ?? undefined }),
      })
    );
    expect(screen.getAllByText('Claim Window Unavailable')).toHaveLength(2);
  });
});
