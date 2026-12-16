import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockConnect = vi.fn();
const mockQuery = vi.fn();
const mockEnd = vi.fn();

vi.mock('pg', () => ({
  Client: class MockPgClient {
    connect = mockConnect;
    query = mockQuery;
    end = mockEnd;
  },
}));

import { readCacheInvalidationWriterRuntime } from '@/schemas/cache-invalidation-writer-runtime';
import { createCacheInvalidationWriter } from './cache-invalidation-writer';

const VALID_RUNTIME = {
  database: {
    certificateAuthority:
      '-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----',
    host: 'pg-relay.usebaci.com',
    login: 'baci_cache_invalidation_provisioner' as const,
    name: 'postgres',
    password: 'secret',
    port: 5432,
  },
};

const VALID_SESSION = {
  rows: [
    {
      database_name: 'postgres',
      login_name: 'baci_cache_invalidation_provisioner',
      role_name: 'baci_cache_invalidation_provisioner',
      safe: true,
      tls: true,
    },
  ],
};

describe('cache-invalidation-writer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConnect.mockResolvedValue(undefined);
    mockEnd.mockResolvedValue(undefined);
  });

  it('returns null when CACHE_INVALIDATION_WRITER_ENABLED is not true', () => {
    expect(readCacheInvalidationWriterRuntime({})).toBeNull();
    expect(createCacheInvalidationWriter(null)).toBeNull();
  });

  it('claims, finishes, and checks dead letters via verified restricted sessions', async () => {
    const writer = createCacheInvalidationWriter(VALID_RUNTIME);
    expect(writer).not.toBeNull();

    mockQuery.mockResolvedValueOnce(VALID_SESSION).mockResolvedValueOnce({
      rows: [
        {
          attempts: 1,
          claim_token: '11111111-1111-4111-8111-111111111111',
          generation: '1',
          merchant_id: '22222222-2222-4222-8222-222222222222',
          product_slugs: ['iphone-16'],
          related_identifiers: ['ogabassey.com'],
          target_id: 'ogabassey',
          target_kind: 'storefront_slug',
        },
      ],
    });
    const claims = await writer?.claimCacheInvalidations(5, 'next-cron-1');
    expect(claims).toEqual([
      {
        attempts: 1,
        claim_token: '11111111-1111-4111-8111-111111111111',
        generation: 1,
        merchant_id: '22222222-2222-4222-8222-222222222222',
        product_slugs: ['iphone-16'],
        related_identifiers: ['ogabassey.com'],
        target_id: 'ogabassey',
        target_kind: 'storefront_slug',
      },
    ]);

    mockQuery
      .mockResolvedValueOnce(VALID_SESSION)
      .mockResolvedValueOnce({ rows: [{ finish_cache_invalidation: true }] });
    const finished = await writer?.finishCacheInvalidation({
      claimToken: '11111111-1111-4111-8111-111111111111',
      generation: 2,
      merchantId: '22222222-2222-4222-8222-222222222222',
      succeeded: true,
      targetId: 'ogabassey',
      targetKind: 'storefront_slug',
    });
    expect(finished).toBe(true);

    mockQuery.mockResolvedValueOnce(VALID_SESSION).mockResolvedValueOnce({
      rows: [{ has_cache_invalidation_dead_letters: false }],
    });
    const deadLetters = await writer?.hasCacheInvalidationDeadLetters();
    expect(deadLetters).toBe(false);
    expect(mockEnd).toHaveBeenCalledTimes(3);
  });

  it('does not coerce unsafe or malformed bigint generation strings', async () => {
    const writer = createCacheInvalidationWriter(VALID_RUNTIME);
    mockQuery.mockResolvedValueOnce(VALID_SESSION).mockResolvedValueOnce({
      rows: [
        { generation: '9007199254740992', target_id: 'overflow' },
        { generation: 'not-a-number', target_id: 'malformed' },
      ],
    });
    const claims = await writer?.claimCacheInvalidations(5, 'next-cron-1');
    expect(claims).toEqual([
      { generation: '9007199254740992', target_id: 'overflow' },
      { generation: 'not-a-number', target_id: 'malformed' },
    ]);
  });

  it('persists a batch of invalidation finishes over one verified session', async () => {
    const writer = createCacheInvalidationWriter(VALID_RUNTIME);
    mockQuery
      .mockResolvedValueOnce(VALID_SESSION)
      .mockResolvedValueOnce({ rows: [{ finish_cache_invalidation: true }] })
      .mockResolvedValueOnce({ rows: [{ finish_cache_invalidation: false }] });

    const results = await writer?.finishCacheInvalidations?.([
      {
        claimToken: '11111111-1111-4111-8111-000000000001',
        generation: 1,
        merchantId: '22222222-2222-4222-8222-222222222222',
        succeeded: true,
        targetId: 'product-1',
        targetKind: 'storefront_product',
      },
      {
        claimToken: '11111111-1111-4111-8111-000000000002',
        errorCode: 'vercel_timeout',
        generation: 1,
        merchantId: '22222222-2222-4222-8222-222222222222',
        retryAfterSeconds: 60,
        succeeded: false,
        targetId: 'product-2',
        targetKind: 'storefront_product',
      },
    ]);

    expect(results).toEqual([true, false]);
    expect(mockConnect).toHaveBeenCalledTimes(1);
    expect(mockEnd).toHaveBeenCalledTimes(1);
    expect(mockQuery).toHaveBeenCalledTimes(3);
  });

  it('skips opening a session when finishCacheInvalidations receives an empty list', async () => {
    const writer = createCacheInvalidationWriter(VALID_RUNTIME);
    await expect(writer?.finishCacheInvalidations?.([])).resolves.toEqual([]);
    expect(mockConnect).not.toHaveBeenCalled();
  });

  it('closes the session and surfaces WRITER_UNAVAILABLE when a mid-batch finish rejects', async () => {
    const writer = createCacheInvalidationWriter(VALID_RUNTIME);
    mockQuery
      .mockResolvedValueOnce(VALID_SESSION)
      .mockResolvedValueOnce({ rows: [{ finish_cache_invalidation: true }] })
      .mockRejectedValueOnce(new Error('statement timeout'));

    await expect(
      writer?.finishCacheInvalidations?.([
        {
          claimToken: '11111111-1111-4111-8111-000000000001',
          generation: 1,
          merchantId: '22222222-2222-4222-8222-222222222222',
          succeeded: true,
          targetId: 'product-1',
          targetKind: 'storefront_product',
        },
        {
          claimToken: '11111111-1111-4111-8111-000000000002',
          generation: 1,
          merchantId: '22222222-2222-4222-8222-222222222222',
          succeeded: true,
          targetId: 'product-2',
          targetKind: 'storefront_product',
        },
        {
          claimToken: '11111111-1111-4111-8111-000000000003',
          generation: 1,
          merchantId: '22222222-2222-4222-8222-222222222222',
          succeeded: true,
          targetId: 'product-3',
          targetKind: 'storefront_product',
        },
      ])
    ).rejects.toMatchObject({ code: 'WRITER_UNAVAILABLE' });

    expect(mockConnect).toHaveBeenCalledTimes(1);
    expect(mockEnd).toHaveBeenCalledTimes(1);
    // Session verification + item 1 + failing item 2; item 3 is not attempted.
    expect(mockQuery).toHaveBeenCalledTimes(3);
  });
});
