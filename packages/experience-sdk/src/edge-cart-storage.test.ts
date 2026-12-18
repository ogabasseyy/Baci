import { CART_CLIENT_CREDENTIAL_HEADER } from '@baci/shared/cart';
import { describe, expect, it } from 'vitest';
import { validateTrustedHandoffUrl } from './edge-cart-handoff-url';
import {
  clearEdgeCartSession,
  EDGE_CART_CREDENTIAL_HEADER,
  EDGE_CART_SESSION_TTL_MS,
  getOrCreateEdgeClientCredential,
  isValidEdgeCartProofToken,
  readEdgeCartSession,
  type StorageLike,
  writeEdgeCartSession,
} from './edge-cart-storage';

function createMapStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

describe('edge-cart-storage & validateTrustedHandoffUrl', () => {
  it('keeps EDGE_CART_CREDENTIAL_HEADER aligned with @baci/shared/cart and validates cp1 proof tokens', () => {
    expect(EDGE_CART_CREDENTIAL_HEADER).toBe(CART_CLIENT_CREDENTIAL_HEADER);
    expect(isValidEdgeCartProofToken('cp1.valid.proof')).toBe(true);
    expect(isValidEdgeCartProofToken('invalid')).toBe(false);
    expect(isValidEdgeCartProofToken('cp1.bad token')).toBe(false);
  });

  it('persists a 7-day rolling TTL session, renews active sessions, and preserves client credential across clear', () => {
    const storage = createMapStorage();
    const now = 1_700_000_000_000;
    const cred1 = getOrCreateEdgeClientCredential(storage);
    expect(cred1).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    );

    writeEdgeCartSession(
      'ogabassey',
      {
        token: 'cp1.session.token',
        scope: 'session',
        cartId: '22222222-2222-4222-8222-222222222222',
        version: 2,
        currency: 'NGN',
      },
      now,
      storage
    );
    expect(
      readEdgeCartSession(
        'ogabassey',
        now + EDGE_CART_SESSION_TTL_MS - 1,
        storage
      )?.token
    ).toBe('cp1.session.token');

    // Rolling renewal extends deadline beyond the initial 7-day window.
    const renewAt = now + 3 * 24 * 60 * 60 * 1000;
    writeEdgeCartSession(
      'ogabassey',
      {
        token: 'cp1.session.renewed',
        scope: 'session',
        cartId: '22222222-2222-4222-8222-222222222222',
        version: 3,
        currency: 'NGN',
      },
      renewAt,
      storage
    );
    expect(
      readEdgeCartSession(
        'ogabassey',
        now + EDGE_CART_SESSION_TTL_MS + 1000,
        storage
      )?.token
    ).toBe('cp1.session.renewed');
    expect(
      readEdgeCartSession(
        'ogabassey',
        renewAt + EDGE_CART_SESSION_TTL_MS,
        storage
      )
    ).toBeNull();

    // Clearing while active removes session immediately without resetting credential.
    writeEdgeCartSession(
      'ogabassey',
      {
        token: 'cp1.session.active2',
        scope: 'session',
        cartId: '22222222-2222-4222-8222-222222222222',
        version: 4,
        currency: 'NGN',
      },
      renewAt,
      storage
    );
    clearEdgeCartSession('ogabassey', storage);
    expect(readEdgeCartSession('ogabassey', renewAt, storage)).toBeNull();
    expect(getOrCreateEdgeClientCredential(storage)).toBe(cred1);
  });

  it('degrades cleanly to in-memory storage when setItem throws QuotaExceededError (Safari private mode)', () => {
    const throwingStorage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    const now = 1_700_000_000_000;
    const cred = getOrCreateEdgeClientCredential(throwingStorage);
    expect(getOrCreateEdgeClientCredential(throwingStorage)).toBe(cred);

    writeEdgeCartSession(
      'safari-private-shop',
      {
        token: 'cp1.private.token',
        scope: 'session',
        cartId: '44444444-4444-4444-8444-444444444444',
        version: 1,
        currency: 'NGN',
      },
      now,
      throwingStorage
    );
    expect(
      readEdgeCartSession('safari-private-shop', now + 1000, throwingStorage)
        ?.token
    ).toBe('cp1.private.token');
    clearEdgeCartSession('safari-private-shop', throwingStorage);
    expect(
      readEdgeCartSession('safari-private-shop', now + 1000, throwingStorage)
    ).toBeNull();
  });

  it('accepts only https://<slug>.usebaci.com/cart#handoff=ch1...&hid=<uuid> and rejects custom domains', () => {
    const ok = validateTrustedHandoffUrl(
      'https://ogabassey.usebaci.com/cart#handoff=ch1.payload.sig&hid=33333333-3333-4333-8333-333333333333',
      'ogabassey'
    );
    expect(ok).toEqual({
      url: 'https://ogabassey.usebaci.com/cart#handoff=ch1.payload.sig&hid=33333333-3333-4333-8333-333333333333',
      handoffId: '33333333-3333-4333-8333-333333333333',
      token: 'ch1.payload.sig',
    });

    for (const untrusted of [
      'https://ogabassey.com/cart#handoff=ch1.payload.sig&hid=33333333-3333-4333-8333-333333333333',
      'https://other-store.usebaci.com/cart#handoff=ch1.payload.sig&hid=33333333-3333-4333-8333-333333333333',
      'http://ogabassey.usebaci.com/cart#handoff=ch1.payload.sig&hid=33333333-3333-4333-8333-333333333333',
      'https://ogabassey.usebaci.com/checkout#handoff=ch1.payload.sig&hid=33333333-3333-4333-8333-333333333333',
      'https://ogabassey.usebaci.com/cart?x=1#handoff=ch1.payload.sig&hid=33333333-3333-4333-8333-333333333333',
      'https://ogabassey.usebaci.com/cart#handoff=badtoken&hid=33333333-3333-4333-8333-333333333333',
    ]) {
      expect(() => validateTrustedHandoffUrl(untrusted, 'ogabassey')).toThrow();
    }
  });
});
