import type { PeerCertificate } from 'node:tls';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const pgMocks = vi.hoisted(() => ({
  clientConfigs: [] as Record<string, unknown>[],
  connect: vi.fn(),
  query: vi.fn(),
  end: vi.fn(),
}));

vi.mock('pg', () => ({
  Client: class MockClient {
    constructor(config: Record<string, unknown>) {
      pgMocks.clientConfigs.push(config);
    }
    connect = pgMocks.connect;
    query = pgMocks.query;
    end = pgMocks.end;
  },
}));

import {
  CacheInvalidationWriterError,
  withVerifiedCacheInvalidationClient,
} from './cache-invalidation-writer-session';

const runtimeConfig = {
  database: {
    host: 'pg-relay.usebaci.com',
    port: 5432,
    name: 'postgres',
    login: 'baci_cache_invalidation_provisioner' as const,
    password: 'secret',
    certificateAuthority:
      '-----BEGIN CERTIFICATE-----\nFAKE\n-----END CERTIFICATE-----',
  },
};

const VALID_SESSION_ROW = {
  database_name: 'postgres',
  login_name: 'baci_cache_invalidation_provisioner',
  role_name: 'baci_cache_invalidation_provisioner',
  safe: true,
  tls: true,
};

describe('withVerifiedCacheInvalidationClient', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pgMocks.clientConfigs.length = 0;
    pgMocks.connect.mockResolvedValue(undefined);
    pgMocks.end.mockResolvedValue(undefined);
  });

  it('executes callback and closes client when least-privilege and TLS checks pass', async () => {
    pgMocks.query.mockResolvedValueOnce({ rows: [VALID_SESSION_ROW] });

    const result = await withVerifiedCacheInvalidationClient(
      runtimeConfig,
      async () => 'ok'
    );

    expect(result).toBe('ok');
    expect(pgMocks.connect).toHaveBeenCalledOnce();
    expect(pgMocks.end).toHaveBeenCalledOnce();
  });

  it.each([
    ['missing session row', []],
    ['duplicate session rows', [VALID_SESSION_ROW, VALID_SESSION_ROW]],
    [
      'mismatched database_name',
      [{ ...VALID_SESSION_ROW, database_name: 'other_db' }],
    ],
    [
      'mismatched login_name',
      [{ ...VALID_SESSION_ROW, login_name: 'other_login' }],
    ],
    ['mismatched role_name', [{ ...VALID_SESSION_ROW, role_name: 'postgres' }]],
    ['safe=false', [{ ...VALID_SESSION_ROW, safe: false }]],
    ['tls=false', [{ ...VALID_SESSION_ROW, tls: false }]],
  ])('throws INVALID_WRITER_SESSION and closes client on %s', async (_label, rows) => {
    pgMocks.query.mockResolvedValueOnce({ rows });
    const callback = vi.fn();

    await expect(
      withVerifiedCacheInvalidationClient(runtimeConfig, callback)
    ).rejects.toMatchObject({
      name: 'CacheInvalidationWriterError',
      code: 'INVALID_WRITER_SESSION',
    });
    expect(callback).not.toHaveBeenCalled();
    expect(pgMocks.end).toHaveBeenCalledOnce();
  });

  it('maps connection and query failures to WRITER_UNAVAILABLE and closes client', async () => {
    pgMocks.connect.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    await expect(
      withVerifiedCacheInvalidationClient(runtimeConfig, async () => 'ok')
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CacheInvalidationWriterError &&
        err.code === 'WRITER_UNAVAILABLE'
    );
    expect(pgMocks.end).toHaveBeenCalledTimes(1);
  });

  it('verifies TLS server identity against tlsServerName when configured for a TCP relay', async () => {
    pgMocks.query.mockResolvedValueOnce({ rows: [VALID_SESSION_ROW] });

    await withVerifiedCacheInvalidationClient(
      {
        database: {
          ...runtimeConfig.database,
          tlsServerName: 'db.aivqthbxdshhltbwipbr.supabase.co',
        },
      },
      async () => 'ok'
    );

    const ssl = pgMocks.clientConfigs[0]?.ssl as {
      checkServerIdentity?: (
        host: string,
        cert: PeerCertificate
      ) => Error | undefined;
    };
    expect(typeof ssl?.checkServerIdentity).toBe('function');
    const matchingCert = {
      subject: { CN: 'db.aivqthbxdshhltbwipbr.supabase.co' },
      subjectaltname: 'DNS:db.aivqthbxdshhltbwipbr.supabase.co',
    } as PeerCertificate;
    expect(
      ssl.checkServerIdentity?.('pg-relay.usebaci.com', matchingCert)
    ).toBeUndefined();
    expect(
      ssl.checkServerIdentity?.('pg-relay.usebaci.com', {
        subject: { CN: 'wrong.example.com' },
        subjectaltname: 'DNS:wrong.example.com',
      } as PeerCertificate)
    ).toBeInstanceOf(Error);
  });
});
