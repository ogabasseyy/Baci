import { describe, expect, it } from 'vitest';
import {
  cloudflareDeleteEnvelopeSchema,
  cloudflareListEnvelopeSchema,
  cloudflareSingleEnvelopeSchema,
  domainLifecycleStateSchema,
  domainVerificationRecordSchema,
  providerCreateStateSchema,
} from './cloudflare-saas';

describe('cloudflare-saas schemas', () => {
  it('validates lifecycle and provider states and rejects unknown values', () => {
    expect(domainLifecycleStateSchema.parse('verifying_routing')).toBe(
      'verifying_routing'
    );
    expect(domainLifecycleStateSchema.safeParse('unknown').success).toBe(false);
    expect(providerCreateStateSchema.parse('indeterminate')).toBe(
      'indeterminate'
    );
    expect(providerCreateStateSchema.safeParse('errored').success).toBe(false);
  });

  it('validates DNS verification records and Cloudflare API envelopes', () => {
    expect(
      domainVerificationRecordSchema.parse({
        name: '_cf-custom-hostname.shop.example.com',
        purpose: 'cloudflare_ownership',
        status: 'pending',
        type: 'TXT',
        value: 'tok-1',
      })
    ).toBeTruthy();

    expect(
      domainVerificationRecordSchema.safeParse({
        name: '',
        purpose: 'routing',
        status: 'pending',
        type: 'CNAME',
        value: 'customers.usebaci.com',
      }).success
    ).toBe(false);

    expect(
      cloudflareSingleEnvelopeSchema.safeParse({
        success: true,
        result: {
          id: 'cf_1',
          hostname: 'shop.example.com',
          status: 'active',
          ssl: { status: 'active', validation_records: [] },
        },
      }).success
    ).toBe(true);

    expect(
      cloudflareListEnvelopeSchema.safeParse({ success: true, result: [] })
        .success
    ).toBe(true);

    expect(
      cloudflareDeleteEnvelopeSchema.safeParse({
        success: true,
        result: { id: 'cf_1' },
      }).success
    ).toBe(true);
  });
});
