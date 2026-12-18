import { expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { createOxygenProvider } from './provider';

it('maps the known booking statement rejection to a safe code without raw provider data', async () => {
  const fetcher = vi.fn().mockResolvedValue(
    Response.json(
      {
        message:
          'User does not have a valid statement and user has option to add another bank',
        privateDetails: 'private bank details',
      },
      { status: 400 }
    )
  );
  const provider = createOxygenProvider({
    environment: 'staging',
    token: async () => 'private',
    fetch: fetcher,
  });
  await expect(provider.call('book', {})).rejects.toMatchObject({
    outcome: 'rejected',
    code: 'OXYGEN_STATEMENT_REQUIRED',
    message: 'Oxygen request could not be confirmed',
  });
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it('recognizes the observed eligibility account-link email response without exposing its body', async () => {
  const provider = createOxygenProvider({
    environment: 'production',
    token: async () => 'private',
    fetch: async () =>
      Response.json(
        {
          message:
            'We have sent the account linking details to link your account to your email.',
          privateDetails: 'private bank details',
        },
        { status: 400 }
      ),
  });
  await expect(provider.call('eligibility', {})).rejects.toMatchObject({
    outcome: 'rejected',
    code: 'OXYGEN_STATEMENT_LINK_SENT',
    message: 'Oxygen request could not be confirmed',
  });
});
it('does not classify an oversized error response as the known statement rejection', async () => {
  const provider = createOxygenProvider({
    environment: 'staging',
    token: async () => 'private',
    fetch: async () =>
      Response.json({ message: 'x'.repeat(17000) }, { status: 400 }),
  });
  await expect(provider.call('book', {})).rejects.toMatchObject({
    outcome: 'rejected',
    code: undefined,
  });
});
it('retains safe login status and static transport code without sending the operation', async () => {
  const { OxygenTransportError } = await import('./transport');
  const fetcher = vi.fn();
  const provider = createOxygenProvider({
    environment: 'staging',
    token: async () => {
      throw new OxygenTransportError('auth_failed', 401);
    },
    fetch: fetcher,
  });
  await expect(provider.call('book', {})).rejects.toMatchObject({
    outcome: 'not_sent',
    diagnostic: {
      kind: 'authentication',
      httpStatus: 401,
      providerCode: 'auth_failed',
      providerMessage: 'Oxygen partner authentication failed.',
    },
  });
  expect(fetcher).not.toHaveBeenCalled();
});
it.each([
  'validate_existing',
  'validate_new',
] as const)('recognizes the observed invalid OTP response for %s', async (operation) => {
  const fetcher = vi
    .fn()
    .mockResolvedValue(
      Response.json(
        { message: 'OTP validation failed. Please try again' },
        { status: 400 }
      )
    );
  const provider = createOxygenProvider({
    environment: 'staging',
    token: async () => 'secret',
    fetch: fetcher,
  });
  await expect(
    provider.call(operation, { otp: '123456' })
  ).rejects.toMatchObject({ outcome: 'rejected', code: 'OXYGEN_OTP_INVALID' });
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it.each([
  ['validate_existing', 500, 'OTP validation failed. Please try again'],
  ['validate_new', 400, 'Unknown validation error'],
  ['book', 400, 'OTP validation failed. Please try again'],
] as const)('does not mislabel another provider failure as an invalid OTP (%s %s)', async (operation, status, message) => {
  const provider = createOxygenProvider({
    environment: 'staging',
    token: async () => 'secret',
    fetch: async () => Response.json({ message }, { status }),
  });
  await expect(provider.call(operation, {})).rejects.toMatchObject({
    code: undefined,
  });
});

it.each([
  ['book', 400, 'User has an active loan', 'OXYGEN_ACTIVE_LOAN'],
  ['book', 500, 'User has an active loan', undefined],
  ['eligibility', 400, 'User has an active loan', undefined],
  ['book', 400, 'Unexpected loan error', undefined],
] as const)('maps active loan only for a definite recognised booking rejection (%s %s)', async (operation, status, message, code) => {
  const provider = createOxygenProvider({
    environment: 'staging',
    token: async () => 'private',
    fetch: vi
      .fn()
      .mockResolvedValue(
        Response.json({ message, privateDetails: 'private' }, { status })
      ),
  });
  await expect(provider.call(operation, {})).rejects.toMatchObject({ code });
});

it.each([
  ['upfront_link', '/v1/partner-loans/send/split/payment-setup'],
  ['repayment_link', '/v1/partner-loans/send/payment-setup'],
] as const)('supports documented %s recovery without approval', async (operation, path) => {
  const fetcher = vi
    .fn()
    .mockResolvedValue(
      Response.json({ url: 'https://payment.hydrogenpay.com/' })
    );
  const provider = createOxygenProvider({
    environment: 'staging',
    token: async () => 'private',
    fetch: fetcher,
  });
  await provider.call(operation, { loan_reference: 'synthetic' });
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(
    `https://staging-api.theoxygen.com/services/partners${path}`,
    expect.objectContaining({
      method: 'POST',
      body: '{"loan_reference":"synthetic"}',
    })
  );
});

it.each([
  408, 500,
])('does not classify an indeterminate HTTP %s statement response as a rejection', async (status) => {
  const fetcher = vi.fn().mockResolvedValue(
    Response.json(
      {
        message:
          'User does not have a valid statement and user has option to add another bank',
      },
      { status }
    )
  );
  const provider = createOxygenProvider({
    environment: 'staging',
    token: async () => 'private',
    fetch: fetcher,
  });
  await expect(provider.call('book', {})).rejects.toMatchObject({
    outcome: 'indeterminate',
    code: undefined,
  });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each([
  ['selfie', 400, 'BVN already exists', 'OXYGEN_EXISTING_BVN'],
  ['selfie', 400, '  bvn   already exists! ', 'OXYGEN_EXISTING_BVN'],
  ['kyc', 400, 'BVN already exists', undefined],
  ['selfie', 500, 'BVN already exists', undefined],
] as const)('classifies %s HTTP %s "%s" with code %s', async (operation, status, message, expectedCode) => {
  const fetcher = vi
    .fn()
    .mockResolvedValue(Response.json({ message }, { status }));
  const provider = createOxygenProvider({
    environment: 'staging',
    token: async () => 'private',
    fetch: fetcher,
  });
  await expect(provider.call(operation, {})).rejects.toMatchObject({
    outcome: status >= 500 ? 'indeterminate' : 'rejected',
    code: expectedCode,
  });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each([
  [400, { message: 'Invalid OTP' }, 'Invalid OTP'],
  [200, { status: false, message: 'Invalid OTP' }, 'Invalid OTP'],
  [
    200,
    { message: 'OTP validation failed. Please try again' },
    'OTP validation failed. Please try again',
  ],
  [
    200,
    { success: false, loan_reference: 'synthetic', error: 'Invalid OTP' },
    'Invalid OTP',
  ],
] as const)('recognizes definite approval OTP rejection on HTTP %s (%j)', async (status, payload, message) => {
  const provider = createOxygenProvider({
    environment: 'staging',
    token: async () => 'secret',
    fetch: async () =>
      Response.json({ ...payload, response_code: 'OTP_INVALID' }, { status }),
  });
  const form = new FormData();
  form.set('otp', '123456');
  await expect(provider.call('approve', form)).rejects.toMatchObject({
    outcome: 'rejected',
    code: 'OXYGEN_OTP_INVALID',
    diagnostic: {
      operation: 'approve',
      capture: 'parsed',
      outcome: 'rejected',
      httpStatus: status,
      providerMessage: message,
      providerCode: 'OTP_INVALID',
    },
  });
});

it.each([
  { status: 'APPROVED', success: false },
  { status: false, split_payment_link: 'https://example.com/' },
  { status: false, repayment_setup_link: null },
  { loan_reference: 'synthetic' },
  { success: true },
  { status: false, data: { status: 'APPROVED' } },
  { status: false, message: 'Unknown approval error' },
])('leaves HTTP 200 approval evidence for normal validation (%j)', async (evidence) => {
  const payload = { message: 'Invalid OTP', ...evidence };
  const provider = createOxygenProvider({
    environment: 'staging',
    token: async () => 'secret',
    fetch: async () => Response.json(payload),
  });
  await expect(provider.call('approve', {})).resolves.toEqual(payload);
});

it('redacts credential values in approval rejection diagnostics and observations', async () => {
  const observe = vi.fn();
  const provider = createOxygenProvider({
    environment: 'staging',
    token: async () => 'private-token',
    observe,
    fetch: async () =>
      Response.json({ message: 'Invalid OTP', response_code: 'private-token' }),
  });
  await expect(provider.call('approve', {})).rejects.toMatchObject({
    diagnostic: { providerMessage: 'Invalid OTP', providerCode: '[redacted]' },
  });
  expect(observe).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      body: undefined,
      failure: expect.objectContaining({ providerCode: '[redacted]' }),
    })
  );
});
