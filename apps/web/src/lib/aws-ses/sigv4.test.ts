import { describe, expect, it } from 'vitest';
import { signAwsRequest } from './sigv4';

describe('signAwsRequest', () => {
  it('produces a deterministic AWS4-HMAC-SHA256 signature and canonical headers', () => {
    const fixedDate = new Date('2026-12-08T12:00:00.000Z');
    const signed = signAwsRequest({
      method: 'POST',
      url: 'https://email.eu-west-1.amazonaws.com/v2/email/outbound-emails',
      region: 'eu-west-1',
      service: 'ses',
      accessKeyId: 'AKIAEXAMPLE123',
      secretAccessKey: 'secret-example-key',
      body: '{"test":true}',
      headers: { 'Content-Type': 'application/json' },
      now: fixedDate,
    });

    expect(signed.host).toBe('email.eu-west-1.amazonaws.com');
    expect(signed['x-amz-date']).toBe('20261208T120000Z');
    expect(signed['x-amz-content-sha256']).toMatch(/^[a-f0-9]{64}$/);
    expect(signed.Authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE123/20261208/eu-west-1/ses/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=7d7098f40ab67c443306416ca4090f9da13e19c083585bbf4c6d7220bb92132c'
    );
  });

  it('produces identical signatures for identical inputs', () => {
    const now = new Date('2026-12-08T12:00:00.000Z');
    const input = {
      method: 'GET',
      url: 'https://email.eu-west-1.amazonaws.com/v2/email/email-identities/ogabassey.com',
      region: 'eu-west-1',
      service: 'ses',
      accessKeyId: 'AKIAEXAMPLE123',
      secretAccessKey: 'secret-example-key',
      now,
    };

    expect(signAwsRequest(input)).toEqual(signAwsRequest(input));
  });
});
