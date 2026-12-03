import { describe, expect, it, vi } from 'vitest';
import {
  hashNormalizedQuizEmailEdge,
  verifyFreshMerchantCustomer,
} from './edge-customer-freshness';

const BASE_OPTS = {
  supabaseUrl: 'https://proj.supabase.co',
  supabaseAnonKey: 'anon-key',
  expectedUserId: 'user-1',
  merchantId: 'merch-1',
  expectedCustomerId: 'cust-1',
};

describe('edge-customer-freshness', () => {
  it('normalizes Gmail dots, plus tags, and googlemail.com identically to origin', async () => {
    const a = await hashNormalizedQuizEmailEdge('A.da+quiz@googlemail.com');
    const b = await hashNormalizedQuizEmailEdge('ada@gmail.com');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).toBe(b);
    expect(await hashNormalizedQuizEmailEdge('')).toBeUndefined();
    expect(await hashNormalizedQuizEmailEdge('invalid')).toBeUndefined();
  });

  it('queries active latest customer row with exact RLS filters and returns email and username', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify([
            {
              id: 'cust-1',
              email: 'a@b.com',
              date_of_birth: '1995-05-01',
              username: 'AdaNew',
            },
          ]),
          {
            status: 200,
          }
        )
    ) as unknown as typeof fetch;

    const res = await verifyFreshMerchantCustomer('Bearer jwt', {
      ...BASE_OPTS,
      nowMs: Date.parse('2026-12-01T00:00:00.000Z'),
      fetchImpl,
    });
    expect(res).toEqual({
      customerId: 'cust-1',
      email: 'a@b.com',
      username: 'AdaNew',
    });
    const calledUrl = String(
      (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]
    );
    expect(calledUrl).toContain(
      '/rest/v1/customers?select=id,email,date_of_birth,username&user_id=eq.user-1&merchant_id=eq.merch-1&deleted_at=is.null&order=created_at.desc,id.desc&limit=1'
    );
  });

  it('rejects underage or missing date_of_birth with 401 QUIZ_PLAYER_PASS_EXPIRED', async () => {
    const nowMs = Date.parse('2026-12-01T00:00:00.000Z');
    await expect(
      verifyFreshMerchantCustomer('Bearer jwt', {
        ...BASE_OPTS,
        nowMs,
        fetchImpl: (async () =>
          new Response(
            JSON.stringify([
              { id: 'cust-1', email: 'a@b.com', date_of_birth: '2015-05-01' },
            ]),
            { status: 200 }
          )) as typeof fetch,
      })
    ).rejects.toMatchObject({ code: 'QUIZ_PLAYER_PASS_EXPIRED', status: 401 });

    await expect(
      verifyFreshMerchantCustomer('Bearer jwt', {
        ...BASE_OPTS,
        nowMs,
        fetchImpl: (async () =>
          new Response(
            JSON.stringify([
              { id: 'cust-1', email: 'a@b.com', date_of_birth: null },
            ]),
            { status: 200 }
          )) as typeof fetch,
      })
    ).rejects.toMatchObject({ code: 'QUIZ_PLAYER_PASS_EXPIRED', status: 401 });
  });

  it('rejects missing or replaced customer with 401 QUIZ_PLAYER_PASS_EXPIRED', async () => {
    await expect(
      verifyFreshMerchantCustomer('Bearer jwt', {
        ...BASE_OPTS,
        fetchImpl: (async () =>
          new Response(JSON.stringify([]), { status: 200 })) as typeof fetch,
      })
    ).rejects.toMatchObject({ code: 'QUIZ_PLAYER_PASS_EXPIRED', status: 401 });

    await expect(
      verifyFreshMerchantCustomer('Bearer jwt', {
        ...BASE_OPTS,
        fetchImpl: (async () =>
          new Response(JSON.stringify([{ id: 'cust-2', email: 'a@b.com' }]), {
            status: 200,
          })) as typeof fetch,
      })
    ).rejects.toMatchObject({ code: 'QUIZ_PLAYER_PASS_EXPIRED', status: 401 });
  });

  it('fails closed on auth errors, malformed payloads, unconfigured anon key, and network failures', async () => {
    await expect(
      verifyFreshMerchantCustomer('Bearer jwt', {
        ...BASE_OPTS,
        supabaseAnonKey: '',
      })
    ).rejects.toMatchObject({ code: 'QUIZ_AUTH_UNAVAILABLE', status: 503 });

    await expect(
      verifyFreshMerchantCustomer('Bearer jwt', {
        ...BASE_OPTS,
        fetchImpl: (async () =>
          new Response('unauthorized', { status: 401 })) as typeof fetch,
      })
    ).rejects.toMatchObject({ code: 'QUIZ_SESSION_REVOKED', status: 401 });

    await expect(
      verifyFreshMerchantCustomer('Bearer jwt', {
        ...BASE_OPTS,
        fetchImpl: (async () =>
          new Response(JSON.stringify({ not: 'an array' }), {
            status: 200,
          })) as typeof fetch,
      })
    ).rejects.toMatchObject({ code: 'QUIZ_AUTH_UNAVAILABLE', status: 503 });

    await expect(
      verifyFreshMerchantCustomer('Bearer jwt', {
        ...BASE_OPTS,
        fetchImpl: (async () =>
          new Response('err', { status: 500 })) as typeof fetch,
      })
    ).rejects.toMatchObject({ code: 'QUIZ_AUTH_UNAVAILABLE', status: 503 });

    await expect(
      verifyFreshMerchantCustomer('Bearer jwt', {
        ...BASE_OPTS,
        fetchImpl: (async () => {
          throw new Error('timeout');
        }) as typeof fetch,
      })
    ).rejects.toMatchObject({ code: 'QUIZ_AUTH_UNAVAILABLE', status: 503 });
  });
});
