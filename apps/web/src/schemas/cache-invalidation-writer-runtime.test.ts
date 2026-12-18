import { describe, expect, it } from 'vitest';
import {
  cacheInvalidationWriterRuntimeSchema,
  readCacheInvalidationWriterRuntime,
} from './cache-invalidation-writer-runtime';

const VALID_ENV: Record<string, string> = {
  CACHE_INVALIDATION_WRITER_DB_CA:
    '-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----',
  CACHE_INVALIDATION_WRITER_DB_HOST: 'pg-relay.usebaci.com',
  CACHE_INVALIDATION_WRITER_DB_NAME: 'postgres',
  CACHE_INVALIDATION_WRITER_DB_PASSWORD: 'strong-secret-password',
  CACHE_INVALIDATION_WRITER_DB_PORT: '5432',
  CACHE_INVALIDATION_WRITER_ENABLED: 'true',
};

describe('cache-invalidation-writer-runtime', () => {
  it('returns null when CACHE_INVALIDATION_WRITER_ENABLED is absent or not true', () => {
    expect(readCacheInvalidationWriterRuntime({})).toBeNull();
    expect(
      readCacheInvalidationWriterRuntime({
        ...VALID_ENV,
        CACHE_INVALIDATION_WRITER_ENABLED: 'false',
      })
    ).toBeNull();
    expect(
      readCacheInvalidationWriterRuntime({
        ...VALID_ENV,
        CACHE_INVALIDATION_WRITER_ENABLED: '1',
      })
    ).toBeNull();
  });

  it('parses a valid enabled runtime configuration', () => {
    expect(readCacheInvalidationWriterRuntime(VALID_ENV)).toEqual({
      database: {
        certificateAuthority: VALID_ENV.CACHE_INVALIDATION_WRITER_DB_CA,
        host: 'pg-relay.usebaci.com',
        login: 'baci_cache_invalidation_provisioner',
        name: 'postgres',
        password: 'strong-secret-password',
        port: 5432,
      },
    });
  });

  it('accepts port boundary values 1 and 65535', () => {
    expect(
      readCacheInvalidationWriterRuntime({
        ...VALID_ENV,
        CACHE_INVALIDATION_WRITER_DB_PORT: '1',
      })?.database.port
    ).toBe(1);
    expect(
      readCacheInvalidationWriterRuntime({
        ...VALID_ENV,
        CACHE_INVALIDATION_WRITER_DB_PORT: '65535',
      })?.database.port
    ).toBe(65535);
  });

  it('returns null when required database env fields are missing or empty', () => {
    for (const key of [
      'CACHE_INVALIDATION_WRITER_DB_CA',
      'CACHE_INVALIDATION_WRITER_DB_HOST',
      'CACHE_INVALIDATION_WRITER_DB_NAME',
      'CACHE_INVALIDATION_WRITER_DB_PASSWORD',
      'CACHE_INVALIDATION_WRITER_DB_PORT',
    ]) {
      expect(
        readCacheInvalidationWriterRuntime({ ...VALID_ENV, [key]: undefined })
      ).toBeNull();
      expect(
        readCacheInvalidationWriterRuntime({ ...VALID_ENV, [key]: '' })
      ).toBeNull();
    }
  });

  it('rejects malformed hosts, database names, and out-of-range ports', () => {
    for (const host of [
      'PG-RELAY.USEBACI.COM',
      '127.0.0.1',
      'localhost',
      '-bad.usebaci.com',
      `${'a'.repeat(250)}.com`,
    ]) {
      expect(
        readCacheInvalidationWriterRuntime({
          ...VALID_ENV,
          CACHE_INVALIDATION_WRITER_DB_HOST: host,
        })
      ).toBeNull();
    }

    for (const name of ['Postgres', '1postgres', 'pg-main', 'a'.repeat(64)]) {
      expect(
        readCacheInvalidationWriterRuntime({
          ...VALID_ENV,
          CACHE_INVALIDATION_WRITER_DB_NAME: name,
        })
      ).toBeNull();
    }

    for (const port of ['0', '-1', '65536', '5432.5', 'abc']) {
      expect(
        readCacheInvalidationWriterRuntime({
          ...VALID_ENV,
          CACHE_INVALIDATION_WRITER_DB_PORT: port,
        })
      ).toBeNull();
    }
  });

  it('enforces strict schema constraints on login, lengths, and unknown keys', () => {
    const base = {
      database: {
        certificateAuthority: VALID_ENV.CACHE_INVALIDATION_WRITER_DB_CA,
        host: 'pg-relay.usebaci.com',
        login: 'baci_cache_invalidation_provisioner' as const,
        name: 'postgres',
        password: 'strong-secret-password',
        port: 5432,
      },
    };

    expect(
      cacheInvalidationWriterRuntimeSchema.safeParse({
        database: { ...base.database, login: 'postgres' },
      }).success
    ).toBe(false);

    expect(
      cacheInvalidationWriterRuntimeSchema.safeParse({
        database: { ...base.database, password: 'x'.repeat(4097) },
      }).success
    ).toBe(false);

    expect(
      cacheInvalidationWriterRuntimeSchema.safeParse({
        database: { ...base.database, certificateAuthority: 'x'.repeat(32769) },
      }).success
    ).toBe(false);

    expect(
      cacheInvalidationWriterRuntimeSchema.safeParse({
        ...base,
        extra: true,
      }).success
    ).toBe(false);
  });

  it('treats blank CACHE_INVALIDATION_WRITER_DB_TLS_SERVER_NAME as unset and rejects invalid values', () => {
    expect(
      readCacheInvalidationWriterRuntime({
        ...VALID_ENV,
        CACHE_INVALIDATION_WRITER_DB_TLS_SERVER_NAME:
          'db.aivqthbxdshhltbwipbr.supabase.co',
      })?.database.tlsServerName
    ).toBe('db.aivqthbxdshhltbwipbr.supabase.co');

    for (const blank of ['', '   ']) {
      const parsed = readCacheInvalidationWriterRuntime({
        ...VALID_ENV,
        CACHE_INVALIDATION_WRITER_DB_TLS_SERVER_NAME: blank,
      });
      expect(parsed).not.toBeNull();
      expect(parsed?.database.tlsServerName).toBeUndefined();
    }

    for (const bad of ['pg-relay.usebaci.com', 'db.short.supabase.co']) {
      expect(
        readCacheInvalidationWriterRuntime({
          ...VALID_ENV,
          CACHE_INVALIDATION_WRITER_DB_TLS_SERVER_NAME: bad,
        })
      ).toBeNull();
    }
  });
});
