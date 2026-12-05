import { describe, expect, it } from 'vitest';
import { sanitizeLoggedProviderFields } from './sanitize-logged-provider-fields';

describe('sanitizeLoggedProviderFields', () => {
  it('preserves UUID-shaped providerRequestId and allowlisted providerCode', () => {
    expect(
      sanitizeLoggedProviderFields({
        providerCode: 'SELFIE_NOT_READY',
        providerRequestId: '550e8400-e29b-41d4-a716-446655440000',
        providerMessage: 'BVN verification pending',
        durationMs: 312.6,
      })
    ).toEqual({
      providerCode: 'SELFIE_NOT_READY',
      providerRequestId: '550e8400-e29b-41d4-a716-446655440000',
      providerMessage: 'BVN verification pending',
      durationMs: 313,
    });
  });

  it('drops non-allowlisted IDs and invalid durations while redacting messages', () => {
    expect(
      sanitizeLoggedProviderFields({
        providerCode: 'bad code with spaces',
        providerRequestId: 'user@example.com',
        providerMessage: 'Failed for 2348001234567 with Bearer secret_tok_123',
        durationMs: Number.NaN,
      })
    ).toEqual({
      providerMessage: expect.not.stringContaining('secret_tok_123'),
    });
  });
});
