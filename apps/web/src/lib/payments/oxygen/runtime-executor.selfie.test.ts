import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import type { OxygenProviderContext } from '@/schemas/oxygen-runtime';
import { createOxygenProvider, OxygenProviderFailure } from './provider';
import { executeOxygenAction } from './runtime-executor';

const app = '60000000-0000-4000-8000-000000000001';
const confirmedKyc = {
  bvn_status: 'DONE',
  nin_status: 'DONE',
  bank_status: 'DONE',
  phone_status: 'DONE',
  selfie_status: 'DONE',
  address_status: 'NOT_DONE',
} as const;

describe('selfie link recovery', () => {
  const saved: OxygenProviderContext = {
    workflowId: app,
    version: 1,
    environment: 'staging',
    partnerReference: 'partner',
    merchantReference: null,
    orderId: app,
    productAmount: 400000,
    orderPhone: '08012345678',
    productName: 'Phone',
    address: '1 Test Street',
    stage: 'eligibility_required',
    state: {
      applicationReference: app,
      validated: true,
      selfieUrl: 'https://selfie.example/expired',
    },
  };

  it.each([
    ['DONE', 'Selfie validation done'],
    ['DONE', '  Selfie  validation done. '],
    ['PROCESSING', 'Selfie validation done'],
    ['NOT_DONE', 'Selfie validation done'],
  ] as const)('reads KYC for the same application after the already-completed rejection (%s, %s)', async (selfieStatus, message) => {
    const kyc = { ...confirmedKyc, selfie_status: selfieStatus };
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ message }, { status: 400 }))
      .mockResolvedValueOnce(Response.json(kyc));
    const provider = createOxygenProvider({
      token: async () => 'test-token',
      environment: 'staging',
      fetch,
    });
    const result = executeOxygenAction(
      saved,
      { action: 'selfie_link' },
      provider,
      new Set()
    );

    if (selfieStatus === 'DONE') {
      await expect(result).resolves.toEqual({
        stage: 'eligibility_required',
        state: { applicationReference: app, validated: true, kyc },
      });
    } else {
      await expect(result).rejects.toBeInstanceOf(OxygenProviderFailure);
    }
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      expect.stringMatching(/\/validate\/kyc\/status$/),
      expect.objectContaining({
        body: JSON.stringify({
          loan_request_reference: app,
          partner_reference: 'partner',
        }),
      })
    );
  });

  it('keeps unrelated selfie errors on the normal failure path', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        Response.json({ message: 'Application not found' }, { status: 400 })
      );
    const provider = createOxygenProvider({
      token: async () => 'test-token',
      environment: 'staging',
      fetch,
    });
    await expect(
      executeOxygenAction(saved, { action: 'selfie_link' }, provider, new Set())
    ).rejects.toBeInstanceOf(OxygenProviderFailure);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('surfaces a failed KYC lookup without confirming the selfie', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        Response.json({ message: 'Selfie validation done' }, { status: 400 })
      )
      .mockResolvedValueOnce(
        Response.json({ message: 'Unavailable' }, { status: 503 })
      );
    const provider = createOxygenProvider({
      token: async () => 'test-token',
      environment: 'staging',
      fetch,
    });
    await expect(
      executeOxygenAction(saved, { action: 'selfie_link' }, provider, new Set())
    ).rejects.toMatchObject({
      diagnostic: { operation: 'kyc', httpStatus: 503 },
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
