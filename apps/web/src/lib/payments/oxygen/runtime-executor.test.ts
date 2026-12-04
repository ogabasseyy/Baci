import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import type { OxygenProviderContext } from '@/schemas/oxygen-runtime';
import { createOxygenProvider, OxygenProviderFailure } from './provider';
import { executeOxygenAction } from './runtime-executor';

const app = '60000000-0000-4000-8000-000000000001';
const loan = '70000000-0000-4000-8000-000000000001';
const context: OxygenProviderContext = {
  workflowId: app,
  stage: 'booked',
  version: 1,
  environment: 'staging',
  partnerReference: 'partner',
  merchantReference: null,
  orderId: app,
  productAmount: 400000,
  orderPhone: '08012345678',
  productName: 'Phone',
  address: '1 Test Street',
  state: {
    applicationReference: app,
    bookingReference: loan,
    validated: true,
    kyc: {
      bvn_status: 'DONE',
      nin_status: 'DONE',
      bank_status: 'DONE',
      phone_status: 'DONE',
      selfie_status: 'DONE',
      address_status: 'NOT_DONE',
    },
  },
};

describe('selfie link recovery', () => {
  const saved: OxygenProviderContext = {
    ...context,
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
    const kyc = { ...context.state.kyc, selfie_status: selfieStatus };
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

describe('provider workflow execution', () => {
  it('queries Oxygen instead of trusting callback completion fields', async () => {
    const call = vi.fn().mockResolvedValue({
      split_payment: { completed: true },
      repayment_setup: { completed: false },
    });
    const result = await executeOxygenAction(
      {
        ...context,
        stage: 'payment_required',
        state: {
          ...context.state,
          booking: {
            loan_reference: loan,
            product_amount: 400000,
            loan_amount: 260000,
            equity_percentage: 35,
            equity_amount: 140000,
            loan_tenure: 3,
            status: 'APPROVED',
          },
        },
      },
      { action: 'refresh_payment_setup' },
      { call },
      new Set()
    );
    expect(call).toHaveBeenCalledWith('payment', { loan_reference: loan });
    expect(result.stage).toBe('payment_required');
    expect(result.state.setupComplete).toBe(false);
  });
  it('does not trigger approval OTP until address is verified', async () => {
    const call = vi.fn();
    await expect(
      executeOxygenAction(
        context,
        { action: 'trigger_approval_otp' },
        { call },
        new Set()
      )
    ).rejects.toThrow();
    expect(call).not.toHaveBeenCalled();
  });
  it('submits a real image and keeps it out of saved state', async () => {
    const call = vi
      .fn()
      .mockResolvedValue({ message: 'Address submitted successfully!' });
    const result = await executeOxygenAction(
      context,
      {
        action: 'submit_address',
        state: 'Lagos',
        lga: 'Ikeja',
        city: 'Ikeja',
        street: 'Street',
        landmark: 'Mall',
        house_number: '1',
      },
      { call },
      new Set(),
      {
        name: 'bill.jpg',
        type: 'image/jpeg',
        bytes: new Uint8Array([255, 216, 255, 224]),
      }
    );
    expect(call.mock.calls[0][1]).toMatchObject({
      loan_request_reference: app,
      partner_reference: 'partner',
      content_type: 'image/jpeg',
      residency_document: '/9j/4A==',
    });
    expect(JSON.stringify(result.state)).not.toContain('residency_document');
    expect(result.stage).toBe('booked');
  });
  it('rejects mismatched booking amounts and foreign hosted links', async () => {
    const call = vi.fn().mockResolvedValue({
      loan_reference: loan,
      product_amount: 400001,
      loan_amount: 260000,
      equity_percentage: 35,
      equity_amount: 140000,
      loan_tenure: 3,
      status: 'BOOKED',
    });
    await expect(
      executeOxygenAction(
        {
          ...context,
          stage: 'plan_required',
          state: {
            ...context.state,
            bookingReference: undefined,
            eligible: true,
            eligibleAmount: 400000,
            minimumAmount: 10000,
            maxTenure: 12,
          },
        },
        { action: 'book', equityPercentage: 35, tenure: 3 },
        { call },
        new Set()
      )
    ).rejects.toThrow();
  });
  it('never reaches activation when both setup flags become complete', async () => {
    const call = vi.fn().mockResolvedValue({
      split_payment: { completed: true },
      repayment_setup: { completed: true },
    });
    const result = await executeOxygenAction(
      {
        ...context,
        stage: 'payment_required',
        state: {
          ...context.state,
          booking: {
            loan_reference: loan,
            product_amount: 400000,
            loan_amount: 260000,
            equity_percentage: 35,
            equity_amount: 140000,
            loan_tenure: 3,
            status: 'APPROVED',
          },
        },
      },
      { action: 'refresh_payment_setup' },
      { call },
      new Set()
    );
    expect(result.stage).toBe('ready_for_activation');
    expect(call).toHaveBeenCalledTimes(1);
  });
});

it('blocks approval when the checkout price changed after booking', async () => {
  const call = vi.fn();
  await expect(
    executeOxygenAction(
      {
        ...context,
        stage: 'approval_required',
        productAmount: 410000,
        state: {
          ...context.state,
          booking: {
            loan_reference: loan,
            product_amount: 400000,
            loan_amount: 260000,
            equity_percentage: 35,
            equity_amount: 140000,
            loan_tenure: 3,
            status: 'BOOKED',
          },
          kyc: {
            bvn_status: 'DONE',
            nin_status: 'DONE',
            bank_status: 'DONE',
            phone_status: 'DONE',
            selfie_status: 'DONE',
            address_status: 'DONE',
          },
        },
      },
      { action: 'trigger_approval_otp' },
      { call },
      new Set()
    )
  ).rejects.toThrow();
  expect(call).not.toHaveBeenCalled();
});

it.each([
  'message',
  'Message',
])('accepts the known %s resend acknowledgment without recreating the application', async (key) => {
  const call = vi
    .fn()
    .mockResolvedValue({ [key]: 'OTP retriggered for validation' });
  await executeOxygenAction(
    {
      ...context,
      stage: 'eligibility_required',
      state: {
        applicationReference: app,
        phone: '2348012345678',
        customerPath: 'existing',
        validated: false,
      },
    },
    { action: 'resend_customer_otp' } as never,
    { call },
    new Set()
  );
  expect(call).toHaveBeenCalledWith('resend_existing', {
    loan_request_reference: app,
    partner_reference: 'partner',
  });
  expect(call).toHaveBeenCalledTimes(1);
});

it('rejects a production provider for a staging context before calling it', async () => {
  const call = vi.fn();
  await expect(
    executeOxygenAction(
      context,
      { action: 'refresh_kyc' },
      { call, environment: 'production' },
      new Set()
    )
  ).rejects.toThrow();
  expect(call).not.toHaveBeenCalled();
});
