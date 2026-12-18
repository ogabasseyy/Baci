import { describe, expect, it } from 'vitest';
import {
  canonicalizeMerchantAgentJson,
  hashMerchantAgentPayload,
  MerchantAgentConfigError,
  signMerchantAgentServerProof,
} from './server-proof';

const SECRET = 'a-very-secure-32-character-secret-key!';

describe('merchant-agent server-proof', () => {
  it('canonicalizes object keys deterministically regardless of insertion order', () => {
    const a = canonicalizeMerchantAgentJson({
      b: 1,
      a: [2, { d: true, c: null }],
    });
    const b = canonicalizeMerchantAgentJson({
      a: [2, { c: null, d: true }],
      b: 1,
    });
    expect(a).toBe(b);
    expect(a).toBe('{"a":[2,{"c":null,"d":true}],"b":1}');
    expect(hashMerchantAgentPayload({ b: 1, a: 2 })).toBe(
      hashMerchantAgentPayload({ a: 2, b: 1 })
    );
  });

  it('rejects non-JSON values (undefined, NaN, circular references)', () => {
    expect(() => canonicalizeMerchantAgentJson(undefined)).toThrow(
      /undefined/i
    );
    expect(() => canonicalizeMerchantAgentJson(Number.NaN)).toThrow(
      /Non-finite/i
    );
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(() => canonicalizeMerchantAgentJson(circular)).toThrow(/Circular/i);
  });

  it('produces identical HMAC signatures for identical inputs and fails closed on missing/short secrets', () => {
    const now = new Date('2026-12-06T20:00:00.000Z');
    const p1 = signMerchantAgentServerProof({
      action: 'create_order',
      merchantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      userId: '11111111-1111-4111-8111-111111111111',
      payload: { z: 1, a: 2 },
      now,
      secret: SECRET,
    });
    const p2 = signMerchantAgentServerProof({
      action: 'create_order',
      merchantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      userId: '11111111-1111-4111-8111-111111111111',
      payload: { a: 2, z: 1 },
      now,
      secret: SECRET,
    });
    expect(p1.signature).toBe(p2.signature);
    expect(p1.payload_hash).toBe(p2.payload_hash);

    expect(() =>
      signMerchantAgentServerProof({
        action: 'create_order',
        merchantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        userId: '11111111-1111-4111-8111-111111111111',
        payload: {},
        secret: 'too-short',
      })
    ).toThrow(MerchantAgentConfigError);
  });
});
