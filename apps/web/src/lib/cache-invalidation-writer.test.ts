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

    mockQuery
      .mockResolvedValueOnce(VALID_SESSION)
      .mockResolvedValueOnce({ rows: [{ target_id: 'ogabassey' }] });
    const claims = await writer?.claimCacheInvalidations(5, 'next-cron-1');
    expect(claims).toEqual([{ target_id: 'ogabassey' }]);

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
});
