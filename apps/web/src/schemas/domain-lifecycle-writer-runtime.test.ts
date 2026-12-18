import { describe, expect, it } from 'vitest';
import {
  domainLifecycleWriterRuntimeSchema,
  readDomainLifecycleWriterRuntime,
} from './domain-lifecycle-writer-runtime';

const VALID_ENV: Record<string, string> = {
  DOMAIN_LIFECYCLE_WRITER_ENABLED: 'true',
  DOMAIN_LIFECYCLE_WRITER_DB_CA:
    '-----BEGIN CERTIFICATE-----\nMOCK\n-----END CERTIFICATE-----',
  DOMAIN_LIFECYCLE_WRITER_DB_HOST: 'db.project.supabase.co',
  DOMAIN_LIFECYCLE_WRITER_DB_NAME: 'postgres',
  DOMAIN_LIFECYCLE_WRITER_DB_PASSWORD: 'secret-password',
  DOMAIN_LIFECYCLE_WRITER_DB_PORT: '5432',
};

describe('domainLifecycleWriterRuntimeSchema & readDomainLifecycleWriterRuntime', () => {
  it('parses a valid enabled environment and coerces port to an integer', () => {
    const runtime = readDomainLifecycleWriterRuntime(VALID_ENV);
    expect(runtime).toEqual({
      database: {
        certificateAuthority: VALID_ENV.DOMAIN_LIFECYCLE_WRITER_DB_CA,
        host: 'db.project.supabase.co',
        login: 'baci_domain_lifecycle_provisioner',
        name: 'postgres',
        password: 'secret-password',
        port: 5432,
      },
    });
  });

  it('returns null when disabled or when required credentials are missing', () => {
    expect(
      readDomainLifecycleWriterRuntime({
        ...VALID_ENV,
        DOMAIN_LIFECYCLE_WRITER_ENABLED: 'false',
      })
    ).toBeNull();

    expect(
      readDomainLifecycleWriterRuntime({
        ...VALID_ENV,
        DOMAIN_LIFECYCLE_WRITER_DB_PASSWORD: '',
      })
    ).toBeNull();

    expect(
      readDomainLifecycleWriterRuntime({
        ...VALID_ENV,
        DOMAIN_LIFECYCLE_WRITER_DB_CA: undefined,
      })
    ).toBeNull();
  });

  it('rejects invalid hostnames, invalid database names, and out-of-range or non-integer ports', () => {
    expect(
      readDomainLifecycleWriterRuntime({
        ...VALID_ENV,
        DOMAIN_LIFECYCLE_WRITER_DB_HOST: 'http://db.project.supabase.co',
      })
    ).toBeNull();

    expect(
      readDomainLifecycleWriterRuntime({
        ...VALID_ENV,
        DOMAIN_LIFECYCLE_WRITER_DB_NAME: '123-invalid',
      })
    ).toBeNull();

    expect(
      readDomainLifecycleWriterRuntime({
        ...VALID_ENV,
        DOMAIN_LIFECYCLE_WRITER_DB_PORT: '0',
      })
    ).toBeNull();

    expect(
      readDomainLifecycleWriterRuntime({
        ...VALID_ENV,
        DOMAIN_LIFECYCLE_WRITER_DB_PORT: '65536',
      })
    ).toBeNull();

    expect(
      readDomainLifecycleWriterRuntime({
        ...VALID_ENV,
        DOMAIN_LIFECYCLE_WRITER_DB_PORT: '5432.5',
      })
    ).toBeNull();
  });

  it('rejects unknown fields and non-provisioner logins in strictObject schema', () => {
    const wrongLogin = domainLifecycleWriterRuntimeSchema.safeParse({
      database: {
        certificateAuthority: 'ca',
        host: 'db.project.supabase.co',
        login: 'postgres',
        name: 'postgres',
        password: 'secret',
        port: 5432,
      },
    });
    expect(wrongLogin.success).toBe(false);

    const extraKey = domainLifecycleWriterRuntimeSchema.safeParse({
      database: {
        certificateAuthority: 'ca',
        extra: true,
        host: 'db.project.supabase.co',
        login: 'baci_domain_lifecycle_provisioner',
        name: 'postgres',
        password: 'secret',
        port: 5432,
      },
    });
    expect(extraKey.success).toBe(false);
  });

  it('treats blank DOMAIN_LIFECYCLE_WRITER_DB_TLS_SERVER_NAME as unset and rejects invalid values', () => {
    expect(
      readDomainLifecycleWriterRuntime({
        ...VALID_ENV,
        DOMAIN_LIFECYCLE_WRITER_DB_TLS_SERVER_NAME:
          'db.aivqthbxdshhltbwipbr.supabase.co',
      })?.database.tlsServerName
    ).toBe('db.aivqthbxdshhltbwipbr.supabase.co');

    for (const blank of ['', '   ']) {
      const parsed = readDomainLifecycleWriterRuntime({
        ...VALID_ENV,
        DOMAIN_LIFECYCLE_WRITER_DB_TLS_SERVER_NAME: blank,
      });
      expect(parsed).not.toBeNull();
      expect(parsed?.database.tlsServerName).toBeUndefined();
    }

    for (const bad of ['pg-relay.usebaci.com', 'db.short.supabase.co']) {
      expect(
        readDomainLifecycleWriterRuntime({
          ...VALID_ENV,
          DOMAIN_LIFECYCLE_WRITER_DB_TLS_SERVER_NAME: bad,
        })
      ).toBeNull();
    }
  });
});
