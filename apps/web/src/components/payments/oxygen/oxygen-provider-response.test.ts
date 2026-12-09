import { describe, expect, it } from 'vitest';
import {
  oxygenActiveLoanMessage,
  oxygenStatementRequiredMessage,
} from '@/lib/payments/oxygen/booking-rejection';
import { oxygenExistingBvnMessage } from '@/lib/payments/oxygen/existing-bvn';
import { oxygenInvalidOtpMessage } from '@/lib/payments/oxygen/otp-rejection';
import {
  decodeOxygenResponse,
  OxygenExistingBvnError,
  OxygenInvalidOtpError,
  OxygenProviderRejectionError,
  OxygenRateLimitError,
  SignInRequired,
} from './oxygen-provider-response';

describe('decodeOxygenResponse', () => {
  it('returns successful JSON without changing the payload', async () => {
    await expect(
      decodeOxygenResponse(Response.json({ value: 'saved' }))
    ).resolves.toEqual({ value: 'saved' });
  });

  it('maps authentication and throttling to their typed errors', async () => {
    await expect(
      decodeOxygenResponse(new Response(null, { status: 401 }))
    ).rejects.toBeInstanceOf(SignInRequired);
    await expect(
      decodeOxygenResponse(new Response(null, { status: 429 }))
    ).rejects.toBeInstanceOf(OxygenRateLimitError);
  });

  it.each([
    ['OXYGEN_ACTIVE_LOAN', oxygenActiveLoanMessage],
    ['OXYGEN_STATEMENT_REQUIRED', oxygenStatementRequiredMessage],
    [
      'OXYGEN_STATEMENT_LINK_SENT',
      'Oxygen sent bank-statement linking instructions to the applicant’s email. Check your email, then return here to check your payment options. Your application is saved.',
    ],
    ['OXYGEN_OTP_INVALID', oxygenInvalidOtpMessage],
    ['OXYGEN_EXISTING_BVN', oxygenExistingBvnMessage],
  ])('maps %s to safe copy', async (code, message) => {
    const result = decodeOxygenResponse(
      Response.json({ code, detail: 'provider secret' }, { status: 409 })
    );
    await expect(result).rejects.toThrow(message);
    if (code === 'OXYGEN_OTP_INVALID')
      await expect(result).rejects.toBeInstanceOf(OxygenInvalidOtpError);
    if (code === 'OXYGEN_EXISTING_BVN')
      await expect(result).rejects.toBeInstanceOf(OxygenExistingBvnError);
  });

  it('does not expose unknown or malformed upstream errors', async () => {
    const result = decodeOxygenResponse(
      new Response('provider secret', { status: 409 })
    );
    await expect(result).rejects.toThrow('Your progress is saved.');
    await expect(result).rejects.not.toThrow('provider secret');
  });

  it('surfaces validated OXYGEN_PROVIDER_REJECTION messages', async () => {
    const result = decodeOxygenResponse(
      Response.json(
        {
          code: 'OXYGEN_PROVIDER_REJECTION',
          error: 'Date of birth does not match NIN record',
          providerMessage: 'Date of birth does not match NIN record',
        },
        { status: 409 }
      )
    );
    await expect(result).rejects.toBeInstanceOf(OxygenProviderRejectionError);
    await expect(result).rejects.toThrow(
      'Date of birth does not match NIN record'
    );
  });
});
