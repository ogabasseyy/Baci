import mycoverai from '@mycoverai/mca-javascript-sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { launchMyCoverSdkFlow } from './mycover-sdk-launch';

vi.mock('@mycoverai/mca-javascript-sdk', () => ({
  default: vi.fn(),
}));

describe('launchMyCoverSdkFlow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('launches claim SDK with full policy and customer prefill', () => {
    const callback = vi.fn();
    launchMyCoverSdkFlow({
      action: 'claim',
      publicKey: ' MCAPUBK_LIVE|123 ',
      productId: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
      policyId: 'mc-pol-uuid',
      policyNumber: 'ACC/AR/12/2026/1',
      claimId: 'clm-1',
      email: 'ada@example.com',
      phone: '+2348012345678',
      customerName: 'Ada Obi',
      callback,
    });

    expect(vi.mocked(mycoverai)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'claim',
        pk: 'MCAPUBK_LIVE|123',
        pid: ['eec0711c-1e4a-453b-a26c-2726e0a1a7cc'],
        policy_id: 'mc-pol-uuid',
        policy_number: 'ACC/AR/12/2026/1',
        claim_id: 'clm-1',
        claim_type: 'Gadget',
        email: 'ada@example.com',
        phone: '+2348012345678',
        customer_name: 'Ada Obi',
        first_name: 'Ada',
        callback,
      })
    );
  });

  it('launches customer self-serve renewal SDK using gateway payment option', () => {
    launchMyCoverSdkFlow({
      action: 'renewal',
      publicKey: 'MCAPUBK_LIVE|123',
      productId: '4ee0455d-2ffb-4b3b-8849-935d6269d9ad',
      policyId: 'mc-pol-uuid',
      policyNumber: 'ACC/AR/12/2026/2',
      email: 'tunde@example.com',
    });

    expect(vi.mocked(mycoverai)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'renewal',
        pk: 'MCAPUBK_LIVE|123',
        pid: ['4ee0455d-2ffb-4b3b-8849-935d6269d9ad'],
        policy_id: 'mc-pol-uuid',
        policy_number: 'ACC/AR/12/2026/2',
        claim_type: undefined,
        payment_option: 'gateway',
      })
    );
  });
});
